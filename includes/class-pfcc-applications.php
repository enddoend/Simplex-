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
}
