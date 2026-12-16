<?php
/**
 * Subscriber-to-Creator contact request lifecycle.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Stores consent metadata only. SimpleX invitations, keys and messages never
 * pass through this service or WordPress storage.
 */
final class PFCC_Contacts {
	private $db;
	private $membership;

	public function __construct( $db, $membership ) {
		$this->db = $db;
		$this->membership = $membership;
	}

	public function list_for_user( $user_id ) {
		$user_id = absint( $user_id );
		$contacts = $this->db->prefix . 'pfcc_contacts';
		$creators = $this->db->prefix . 'pfcc_creators';
		$rows = $this->db->get_results(
			$this->db->prepare(
				"SELECT c.id, c.creator_id, c.subscriber_user_id, c.status, c.created_at, c.updated_at, c.approved_at, p.user_id AS creator_user_id, p.display_name
				FROM {$contacts} c INNER JOIN {$creators} p ON p.id = c.creator_id
				WHERE c.subscriber_user_id = %d OR p.user_id = %d
				ORDER BY c.updated_at DESC LIMIT 200",
				$user_id,
				$user_id
			),
			ARRAY_A
		);
		if ( ! is_array( $rows ) ) {
			return array();
		}
		foreach ( $rows as &$row ) {
			$row['can_access_chat'] = false;
			if ( 'approved' !== $row['status'] ) {
				continue;
			}
			$creator = $this->db->get_row(
				$this->db->prepare(
					"SELECT status, membership_level_id FROM {$creators} WHERE id = %d LIMIT 1",
					(int) $row['creator_id']
				),
				ARRAY_A
			);
			if ( ! $creator || 'active' !== $creator['status'] ) {
				continue;
			}
			$row['can_access_chat'] = $this->membership->has_active_membership_for_level(
				(int) $row['subscriber_user_id'],
				(int) $creator['membership_level_id']
			);
		}
		unset( $row );
		return $rows;
	}


	/**
	 * Re-authorize a contact immediately before the browser opens its chat.
	 *
	 * This is an eligibility check only; it does not create a transport session
	 * or authorize a message to bypass subsequent membership checks.
	 *
	 * @param int $user_id Current WordPress user.
	 * @param int $contact_id Contact relationship ID.
	 * @return array|WP_Error
	 */
	public function authorize_chat( $user_id, $contact_id ) {
		$user_id = absint( $user_id );
		$contact_id = absint( $contact_id );
		if ( ! $user_id || ! $contact_id ) {
			return new WP_Error( 'pfcc_invalid_chat_access', __( 'The chat access request is invalid.', 'pf-cc-encrypted-chat' ), array( 'status' => 400 ) );
		}

		$contacts = $this->db->prefix . 'pfcc_contacts';
		$creators = $this->db->prefix . 'pfcc_creators';
		$row = $this->db->get_row(
			$this->db->prepare(
				"SELECT c.id, c.creator_id, c.subscriber_user_id, c.status, p.user_id AS creator_user_id, p.membership_level_id, p.status AS creator_status
				FROM {$contacts} c INNER JOIN {$creators} p ON p.id = c.creator_id WHERE c.id = %d LIMIT 1",
				$contact_id
			),
			ARRAY_A
		);

		if ( ! $row ) {
			return new WP_Error( 'pfcc_contact_not_found', __( 'The contact relationship was not found.', 'pf-cc-encrypted-chat' ), array( 'status' => 404 ) );
		}

		$is_subscriber = (int) $row['subscriber_user_id'] === $user_id;
		$is_creator = (int) $row['creator_user_id'] === $user_id;
		if ( ! $is_subscriber && ! $is_creator ) {
			return new WP_Error( 'pfcc_forbidden', __( 'You cannot access this chat.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) );
		}
		if ( 'approved' !== $row['status'] ) {
			return new WP_Error( 'pfcc_contact_not_approved', __( 'This contact is not approved for chat.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) );
		}
		if ( 'active' !== $row['creator_status'] ) {
			return new WP_Error( 'pfcc_creator_unavailable', __( 'This Creator is not currently available.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) );
		}
		if ( ! $this->membership->has_active_membership_for_level( (int) $row['subscriber_user_id'], (int) $row['membership_level_id'] ) ) {
			return new WP_Error( 'pfcc_membership_required', __( 'An active membership for this Creator is required to access chat.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) );
		}

		return array(
			'allowed' => true,
			'contact_id' => (int) $row['id'],
			'creator_id' => (int) $row['creator_id'],
		);
	}

	public function request( $subscriber_id, $creator_id ) {
		$subscriber_id = absint( $subscriber_id );
		$creator_id = absint( $creator_id );
		if ( ! $subscriber_id || ! $creator_id ) {
			return new WP_Error( 'pfcc_invalid_contact', __( 'The contact request is invalid.', 'pf-cc-encrypted-chat' ), array( 'status' => 400 ) );
		}
		$creators = $this->db->prefix . 'pfcc_creators';
		$creator = $this->db->get_row( $this->db->prepare(
			"SELECT id, user_id, membership_level_id FROM {$creators} WHERE id = %d AND status = 'active' LIMIT 1",
			$creator_id
		), ARRAY_A );
		if ( ! $creator ) {
			return new WP_Error( 'pfcc_creator_unavailable', __( 'This Creator is not available.', 'pf-cc-encrypted-chat' ), array( 'status' => 404 ) );
		}
		if ( (int) $creator['user_id'] === $subscriber_id ) {
			return new WP_Error( 'pfcc_self_contact', __( 'You cannot request a contact with your own Creator profile.', 'pf-cc-encrypted-chat' ), array( 'status' => 400 ) );
		}
		if ( ! $this->membership->has_active_membership_for_level( $subscriber_id, (int) $creator['membership_level_id'] ) ) {
			return new WP_Error( 'pfcc_membership_required', __( 'An active membership for this exact Creator level is required.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) );
		}
		$rate_key = 'pfcc_contact_requests_' . $subscriber_id;
		$rate_count = (int) get_transient( $rate_key );
		if ( $rate_count >= 10 ) {
			return new WP_Error( 'pfcc_contact_rate_limited', __( 'Too many contact requests. Please try again later.', 'pf-cc-encrypted-chat' ), array( 'status' => 429 ) );
		}
		$table = $this->db->prefix . 'pfcc_contacts';
		$existing = $this->db->get_row( $this->db->prepare(
			"SELECT id, status FROM {$table} WHERE creator_id = %d AND subscriber_user_id = %d LIMIT 1",
			$creator_id,
			$subscriber_id
		), ARRAY_A );
		$now = current_time( 'mysql', true );
		if ( $existing ) {
			if ( 'revoked' !== $existing['status'] && 'rejected' !== $existing['status'] ) {
				return new WP_Error( 'pfcc_contact_exists', __( 'A contact request or relationship already exists.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
			}
			$updated = $this->db->update( $table, array( 'status' => 'requested', 'updated_at' => $now, 'approved_at' => null ), array( 'id' => (int) $existing['id'], 'status' => $existing['status'] ), array( '%s', '%s', '%s' ), array( '%d', '%s' ) );
			if ( 1 !== (int) $updated ) {
				return new WP_Error( 'pfcc_contact_race', __( 'The contact relationship changed. Refresh and try again.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
			}
			set_transient( $rate_key, $rate_count + 1, HOUR_IN_SECONDS );
			return array( 'id' => (int) $existing['id'], 'status' => 'requested' );
		}
		$inserted = $this->db->insert( $table, array(
			'creator_id' => $creator_id,
			'subscriber_user_id' => $subscriber_id,
			'status' => 'requested',
			'created_at' => $now,
			'updated_at' => $now,
		), array( '%d', '%d', '%s', '%s', '%s' ) );
		if ( false === $inserted ) {
			return new WP_Error( 'pfcc_contact_save_failed', __( 'The contact request could not be saved.', 'pf-cc-encrypted-chat' ), array( 'status' => 500 ) );
		}
		set_transient( $rate_key, $rate_count + 1, HOUR_IN_SECONDS );
		return array( 'id' => (int) $this->db->insert_id, 'status' => 'requested' );
	}

	public function transition( $actor_id, $contact_id, $decision ) {
		$actor_id = absint( $actor_id );
		$contact_id = absint( $contact_id );
		$allowed = array( 'approve', 'reject', 'revoke', 'cancel' );
		if ( ! $actor_id || ! $contact_id || ! in_array( $decision, $allowed, true ) ) {
			return new WP_Error( 'pfcc_invalid_contact_action', __( 'The contact action is invalid.', 'pf-cc-encrypted-chat' ), array( 'status' => 400 ) );
		}
		$contacts = $this->db->prefix . 'pfcc_contacts';
		$creators = $this->db->prefix . 'pfcc_creators';
		$row = $this->db->get_row( $this->db->prepare(
			"SELECT c.id, c.creator_id, c.subscriber_user_id, c.status, p.user_id AS creator_user_id, p.membership_level_id, p.status AS creator_status
			FROM {$contacts} c INNER JOIN {$creators} p ON p.id = c.creator_id WHERE c.id = %d LIMIT 1",
			$contact_id
		), ARRAY_A );
		if ( ! $row ) {
			return new WP_Error( 'pfcc_contact_not_found', __( 'The contact relationship was not found.', 'pf-cc-encrypted-chat' ), array( 'status' => 404 ) );
		}
		$is_creator = (int) $row['creator_user_id'] === $actor_id;
		$is_subscriber = (int) $row['subscriber_user_id'] === $actor_id;
		if ( ! $is_creator && ! $is_subscriber ) {
			return new WP_Error( 'pfcc_forbidden', __( 'You cannot change this contact relationship.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) );
		}
		$from = $row['status'];
		$to = '';
		if ( 'approve' === $decision || 'reject' === $decision ) {
			if ( ! $is_creator || 'requested' !== $from ) {
				return new WP_Error( 'pfcc_invalid_transition', __( 'Only the Creator can review a pending request.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
			}
			if ( 'approve' === $decision ) {
				if ( 'active' !== $row['creator_status'] || ! $this->membership->has_active_membership_for_level( (int) $row['subscriber_user_id'], (int) $row['membership_level_id'] ) ) {
					return new WP_Error( 'pfcc_membership_required', __( 'The Subscriber no longer has the required active membership.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) );
				}
				$to = 'approved';
			} else {
				$to = 'rejected';
			}
		} elseif ( 'revoke' === $decision ) {
			if ( ! $is_creator || 'approved' !== $from ) {
				return new WP_Error( 'pfcc_invalid_transition', __( 'Only the Creator can revoke an approved relationship.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
			}
			$to = 'revoked';
		} else {
			if ( ! $is_subscriber || 'requested' !== $from ) {
				return new WP_Error( 'pfcc_invalid_transition', __( 'Only the Subscriber can cancel a pending request.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
			}
			$to = 'revoked';
		}
		$now = current_time( 'mysql', true );
		$data = array( 'status' => $to, 'updated_at' => $now );
		$formats = array( '%s', '%s' );
		if ( 'approved' === $to ) {
			$data['approved_at'] = $now;
			$formats[] = '%s';
		}
		$updated = $this->db->update( $contacts, $data, array( 'id' => $contact_id, 'status' => $from ), $formats, array( '%d', '%s' ) );
		if ( 1 !== (int) $updated ) {
			return new WP_Error( 'pfcc_contact_race', __( 'The contact relationship changed. Refresh and try again.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
		}
		return array( 'id' => $contact_id, 'status' => $to );
	}
}
