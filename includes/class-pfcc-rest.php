<?php
/**
 * Read-only REST endpoints for the standalone plugin foundation.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers safe account and Creator-directory endpoints.
 *
 * Membership-protected contact mutations are intentionally not exposed until
 * the installed Restrict Content Pro version has been verified and tested.
 */
final class PFCC_REST {

	/**
	 * Register routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route(
			PFCC_REST_NAMESPACE,
			'/me',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_me' ),
				'permission_callback' => array( $this, 'require_login' ),
			)
		);

		register_rest_route(
			PFCC_REST_NAMESPACE,
			'/creators',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_creators' ),
				'permission_callback' => '__return_true',
				'args'                => array(
					'page' => array(
						'default'           => 1,
						'sanitize_callback' => 'absint',
					),
					'search' => array(
						'default'           => '',
						'sanitize_callback' => 'sanitize_text_field',
					),
				),
			)
		);

		register_rest_route(
			PFCC_REST_NAMESPACE,
			'/status',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_status' ),
				'permission_callback' => '__return_true',
			)
		);
	}

	/**
	 * Require a logged-in WordPress user.
	 *
	 * @return bool|WP_Error
	 */
	public function require_login() {
		if ( ! is_user_logged_in() ) {
			return new WP_Error( 'pfcc_login_required', __( 'Please log in.', 'pf-cc-encrypted-chat' ), array( 'status' => 401 ) );
		}
		return true;
	}

	/**
	 * Return WordPress account context. Subscriber browsing is available to any
	 * logged-in account; Creator status is derived only from the server table.
	 *
	 * @return WP_REST_Response
	 */
	public function get_me() {
		global $wpdb;

		$user_id = get_current_user_id();
		$table   = $wpdb->prefix . 'pfcc_creators';
		$creator = $wpdb->get_row(
			$wpdb->prepare(
				"SELECT id, display_name, description, status FROM {$table} WHERE user_id = %d LIMIT 1",
				$user_id
			),
			ARRAY_A
		);

		return rest_ensure_response(
			array(
				'user_id' => $user_id,
				'roles'   => array(
					'subscriber' => true,
					'creator'    => $creator && 'active' === $creator['status'],
				),
				'creator' => $creator ?: null,
			)
		);
	}

	/**
	 * Return active public Creator profiles.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response
	 */
	public function get_creators( $request ) {
		global $wpdb;

		$table   = $wpdb->prefix . 'pfcc_creators';
		$page    = max( 1, min( 10000, (int) $request->get_param( 'page' ) ) );
		$per_page = 20;
		$search  = trim( sanitize_text_field( (string) $request->get_param( 'search' ) ) );
		$search  = function_exists( 'mb_substr' ) ? mb_substr( $search, 0, 100 ) : substr( $search, 0, 100 );
		$offset  = ( $page - 1 ) * $per_page;

		if ( '' !== $search ) {
			$like  = '%' . $wpdb->esc_like( $search ) . '%';
			$items = $wpdb->get_results(
				$wpdb->prepare(
					"SELECT id, display_name, description FROM {$table}
					WHERE status = 'active' AND (display_name LIKE %s OR description LIKE %s)
					ORDER BY display_name ASC LIMIT %d OFFSET %d",
					$like,
					$like,
					$per_page,
					$offset
				),
				ARRAY_A
			);
			$total = (int) $wpdb->get_var(
				$wpdb->prepare(
					"SELECT COUNT(*) FROM {$table}
					WHERE status = 'active' AND (display_name LIKE %s OR description LIKE %s)",
					$like,
					$like
				)
			);
		} else {
			$items = $wpdb->get_results(
				$wpdb->prepare(
					"SELECT id, display_name, description FROM {$table}
					WHERE status = 'active' ORDER BY display_name ASC LIMIT %d OFFSET %d",
					$per_page,
					$offset
				),
				ARRAY_A
			);
			$total = (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$table} WHERE status = 'active'" );
		}

		return rest_ensure_response(
			array(
				'items'       => is_array( $items ) ? $items : array(),
				'page'        => $page,
				'per_page'    => $per_page,
				'total'       => $total,
				'total_pages' => (int) ceil( $total / $per_page ),
			)
		);
	}

	/**
	 * Report which product layers are configured without claiming chat is live.
	 *
	 * @return WP_REST_Response
	 */
	public function get_status() {
		return rest_ensure_response(
			array(
				'plugin'                 => PFCC_VERSION,
				'wordpress_integration'  => 'foundation',
				'membership_integration' => ( function_exists( 'rcp_get_customer_by_user_id' ) && function_exists( 'rcp_get_membership_level' ) ) ? 'api_detected_unverified' : 'not_detected',
				'browser_identity'       => 'not_configured',
				'simplex_engine'         => 'not_selected',
				'end_to_end_chat'        => 'not_available',
				'message_storage'        => 'not_on_wordpress',
			)
		);
	}
}
