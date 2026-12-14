<?php
/**
 * Creator application storage and submission rules.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Stores Creator applications without granting Creator access.
 */
final class PFCC_Applications {

	/** @var wpdb */
	private $db;

	/**
	 * @param wpdb $db WordPress database connection.
	 */
	public function __construct( $db ) {
		$this->db = $db;
	}

	/**
	 * Submit or retrieve the current user's pending application.
	 *
	 * @param int    $user_id Applicant user ID.
	 * @param string $name Proposed public name.
	 * @param string $description Proposed profile description.
	 * @return array|WP_Error
	 */
	public function submit( $user_id, $name, $description ) {
		$user_id     = absint( $user_id );
		$name        = sanitize_text_field( $name );
		$description = sanitize_textarea_field( $description );
		$name_length = function_exists( 'mb_strlen' ) ? mb_strlen( $name ) : strlen( $name );
		$desc_length = function_exists( 'mb_strlen' ) ? mb_strlen( $description ) : strlen( $description );

		if ( ! $user_id || ! get_user_by( 'id', $user_id ) ) {
			return new WP_Error( 'pfcc_invalid_user', __( 'The applicant account is not valid.', 'pf-cc-encrypted-chat' ), array( 'status' => 400 ) );
		}

		if ( $name_length < 2 || $name_length > 80 || $desc_length > 1000 ) {
			return new WP_Error( 'pfcc_invalid_application', __( 'Check the name and description lengths.', 'pf-cc-encrypted-chat' ), array( 'status' => 400 ) );
		}

		$table = $this->db->prefix . 'pfcc_applications';
		$existing = $this->db->get_row(
			$this->db->prepare(
				"SELECT id, proposed_name, description, status, created_at FROM {$table} WHERE user_id = %d AND status = 'pending' LIMIT 1",
				$user_id
			),
			ARRAY_A
		);

		if ( $existing ) {
			return new WP_Error( 'pfcc_application_pending', __( 'You already have a pending Creator application.', 'pf-cc-encrypted-chat' ), array( 'status' => 409, 'application' => $existing ) );
		}

		$now = current_time( 'mysql', true );
		$inserted = $this->db->insert(
			$table,
			array(
				'user_id'       => $user_id,
				'pending_user_id' => $user_id,
				'proposed_name' => $name,
				'description'   => $description,
				'status'        => 'pending',
				'created_at'    => $now,
				'updated_at'    => $now,
			),
			array( '%d', '%d', '%s', '%s', '%s', '%s', '%s' )
		);

		if ( false === $inserted ) {
			// The unique nullable pending_user_id index is the concurrency guard.
			if ( false !== strpos( (string) $this->db->last_error, 'Duplicate entry' ) ) {
				return new WP_Error( 'pfcc_application_pending', __( 'You already have a pending Creator application.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
			}
			return new WP_Error( 'pfcc_application_save_failed', __( 'The application could not be saved.', 'pf-cc-encrypted-chat' ), array( 'status' => 500 ) );
		}

		return array(
			'id'         => (int) $this->db->insert_id,
			'status'     => 'pending',
			'created_at' => $now,
		);
	}

	/**
	 * Get the latest application for one user.
	 *
	 * @param int $user_id User ID.
	 * @return array|null
	 */
	public function get_for_user( $user_id ) {
		$table = $this->db->prefix . 'pfcc_applications';
		$row   = $this->db->get_row(
			$this->db->prepare(
				"SELECT id, proposed_name, description, status, created_at, updated_at FROM {$table} WHERE user_id = %d ORDER BY id DESC LIMIT 1",
				absint( $user_id )
			),
			ARRAY_A
		);
		return $row ?: null;
	}

	/**
	 * List pending applications for administrators.
	 *
	 * @param int $limit Maximum number of rows.
	 * @return array
	 */
	public function list_pending( $limit = 50 ) {
		$table = $this->db->prefix . 'pfcc_applications';
		$limit = max( 1, min( 100, absint( $limit ) ) );
		$rows  = $this->db->get_results(
			$this->db->prepare(
				"SELECT a.id, a.user_id, a.proposed_name, a.description, a.created_at, u.user_email
				FROM {$table} a
				LEFT JOIN {$this->db->users} u ON u.ID = a.user_id
				WHERE a.status = 'pending'
				ORDER BY a.created_at ASC
				LIMIT %d",
				$limit
			),
			ARRAY_A
		);
		return is_array( $rows ) ? $rows : array();
	}

	/**
	 * Approve or reject a pending application.
	 *
	 * Approval is fail-closed: the selected RCP membership level must exist
	 * through the installed Restrict Content Pro API before a Creator is made active.
	 *
	 * @param int    $application_id Application ID.
	 * @param string $decision       approve or reject.
	 * @param int    $level_id       RCP membership level ID for approval.
	 * @param int    $reviewer_id    Administrator user ID.
	 * @return true|WP_Error
	 */
	public function review( $application_id, $decision, $level_id, $reviewer_id ) {
		$application_id = absint( $application_id );
		$level_id       = absint( $level_id );
		$reviewer_id    = absint( $reviewer_id );

		if ( ! $application_id || ! $reviewer_id || ! in_array( $decision, array( 'approve', 'reject' ), true ) ) {
			return new WP_Error( 'pfcc_invalid_review', __( 'The review request is invalid.', 'pf-cc-encrypted-chat' ) );
		}

		if ( 'approve' === $decision ) {
			if ( ! $level_id || ! function_exists( 'rcp_get_membership_level' ) ) {
				return new WP_Error( 'pfcc_rcp_unavailable', __( 'Approval requires Restrict Content Pro and a valid membership level.', 'pf-cc-encrypted-chat' ) );
			}

			try {
				$level = rcp_get_membership_level( $level_id );
			} catch ( Throwable $error ) {
				$level = false;
			}

			if ( ! is_object( $level ) ) {
				return new WP_Error( 'pfcc_invalid_rcp_level', __( 'The selected RCP membership level could not be verified. No changes were made.', 'pf-cc-encrypted-chat' ) );
			}
		}

		$applications_table = $this->db->prefix . 'pfcc_applications';
		$creators_table     = $this->db->prefix . 'pfcc_creators';
		$application        = $this->db->get_row(
			$this->db->prepare(
				"SELECT id, user_id, proposed_name, description FROM {$applications_table} WHERE id = %d AND status = 'pending' LIMIT 1",
				$application_id
			),
			ARRAY_A
		);

		if ( ! $application ) {
			return new WP_Error( 'pfcc_application_not_pending', __( 'This application is no longer pending.', 'pf-cc-encrypted-chat' ) );
		}

		$started = $this->db->query( 'START TRANSACTION' );
		if ( false === $started ) {
			return new WP_Error( 'pfcc_review_transaction_failed', __( 'The review could not be started safely. No changes were made.', 'pf-cc-encrypted-chat' ) );
		}
		$now = current_time( 'mysql', true );

		if ( 'approve' === $decision ) {
			$existing_creator = $this->db->get_var(
				$this->db->prepare( "SELECT id FROM {$creators_table} WHERE user_id = %d LIMIT 1", (int) $application['user_id'] )
			);

			if ( $existing_creator ) {
				$creator_result = $this->db->update(
					$creators_table,
					array(
						'membership_level_id' => $level_id,
						'display_name'        => $application['proposed_name'],
						'description'         => $application['description'],
						'status'              => 'active',
						'updated_at'          => $now,
					),
					array( 'user_id' => (int) $application['user_id'] ),
					array( '%d', '%s', '%s', '%s', '%s' ),
					array( '%d' )
				);
			} else {
				$creator_result = $this->db->insert(
					$creators_table,
					array(
						'user_id'             => (int) $application['user_id'],
						'membership_level_id' => $level_id,
						'display_name'        => $application['proposed_name'],
						'description'         => $application['description'],
						'status'              => 'active',
						'created_at'          => $now,
						'updated_at'          => $now,
					),
					array( '%d', '%d', '%s', '%s', '%s', '%s', '%s' )
				);
			}

			if ( false === $creator_result ) {
				$this->db->query( 'ROLLBACK' );
				return new WP_Error( 'pfcc_creator_save_failed', __( 'The Creator profile could not be saved. The application remains pending.', 'pf-cc-encrypted-chat' ) );
			}
		}

		$new_status = 'approve' === $decision ? 'approved' : 'rejected';
		$updated = $this->db->update(
			$applications_table,
			array(
				'status'          => $new_status,
				'pending_user_id' => null,
				'reviewed_by'     => $reviewer_id,
				'reviewed_at'     => $now,
				'updated_at'      => $now,
			),
			array( 'id' => $application_id, 'status' => 'pending' ),
			array( '%s', '%d', '%d', '%s', '%s' ),
			array( '%d', '%s' )
		);

		if ( 1 !== (int) $updated ) {
			$this->db->query( 'ROLLBACK' );
			return new WP_Error( 'pfcc_review_race', __( 'The application changed during review. Refresh the page and try again.', 'pf-cc-encrypted-chat' ) );
		}

		$committed = $this->db->query( 'COMMIT' );
		if ( false === $committed ) {
			$this->db->query( 'ROLLBACK' );
			return new WP_Error( 'pfcc_review_commit_failed', __( 'The review could not be committed. Please check the database before retrying.', 'pf-cc-encrypted-chat' ) );
		}
		return true;
	}

}
