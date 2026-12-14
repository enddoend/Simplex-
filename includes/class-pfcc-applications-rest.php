<?php
/**
 * Creator application REST endpoints.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Exposes applicant-owned read and submit operations only.
 */
final class PFCC_Applications_REST {

	/** @var PFCC_Applications */
	private $applications;

	/**
	 * @param PFCC_Applications $applications Application service.
	 */
	public function __construct( $applications ) {
		$this->applications = $applications;
	}

	/**
	 * Register application routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route(
			PFCC_REST_NAMESPACE,
			'/creator-applications',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'submit' ),
				'permission_callback' => array( $this, 'require_login' ),
				'args'                => array(
					'proposed_name' => array(
						'required'          => true,
						'type'              => 'string',
						'sanitize_callback' => 'sanitize_text_field',
					),
					'description' => array(
						'default'           => '',
						'type'              => 'string',
						'sanitize_callback' => 'sanitize_textarea_field',
					),
				),
			)
		);

		register_rest_route(
			PFCC_REST_NAMESPACE,
			'/creator-applications/me',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_mine' ),
				'permission_callback' => array( $this, 'require_login' ),
			)
		);
	}

	/**
	 * Require a logged-in user.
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
	 * Submit a Creator application.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function submit( $request ) {
		$user_id = get_current_user_id();
		$rate_key = 'pfcc_app_rate_' . $user_id;
		if ( get_transient( $rate_key ) ) {
			return new WP_Error( 'pfcc_application_rate_limited', __( 'Please wait before submitting another application.', 'pf-cc-encrypted-chat' ), array( 'status' => 429 ) );
		}

		$result = $this->applications->submit(
			$user_id,
			(string) $request->get_param( 'proposed_name' ),
			(string) $request->get_param( 'description' )
		);

		if ( is_wp_error( $result ) ) {
			return $result;
		}

		set_transient( $rate_key, 1, HOUR_IN_SECONDS );
		return new WP_REST_Response( array( 'success' => true, 'data' => $result ), 201 );
	}

	/**
	 * Return the current user's latest application.
	 *
	 * @return WP_REST_Response
	 */
	public function get_mine() {
		return rest_ensure_response(
			array(
				'application' => $this->applications->get_for_user( get_current_user_id() ),
			)
		);
	}
}
