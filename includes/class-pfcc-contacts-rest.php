<?php
/**
 * Authenticated contact relationship REST endpoints.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class PFCC_Contacts_REST {
	private $contacts;
	private $device_auth;

	public function __construct( $contacts, $device_auth ) {
		$this->contacts = $contacts;
		$this->device_auth = $device_auth;
	}

	public function register_routes() {
		register_rest_route( PFCC_REST_NAMESPACE, '/contacts', array(
			array(
				'methods' => WP_REST_Server::READABLE,
				'callback' => array( $this, 'list_contacts' ),
				'permission_callback' => array( $this, 'require_login' ),
			),
			array(
				'methods' => WP_REST_Server::CREATABLE,
				'callback' => array( $this, 'create_contact' ),
				'permission_callback' => array( $this, 'require_signed_device' ),
				'args' => array(
					'creator_id' => array( 'required' => true, 'type' => 'integer', 'sanitize_callback' => 'absint' ),
				),
			),
		) );
		register_rest_route( PFCC_REST_NAMESPACE, '/contacts/(?P<id>\\d+)/chat-access', array(
			'methods' => WP_REST_Server::READABLE,
			'callback' => array( $this, 'authorize_chat' ),
			'permission_callback' => array( $this, 'require_signed_device' ),
		) );
		register_rest_route( PFCC_REST_NAMESPACE, '/contacts/(?P<id>\d+)/transition', array(
			'methods' => WP_REST_Server::CREATABLE,
			'callback' => array( $this, 'transition' ),
			'permission_callback' => array( $this, 'require_signed_device' ),
			'args' => array(
				'decision' => array( 'required' => true, 'type' => 'string', 'enum' => array( 'approve', 'reject', 'revoke', 'cancel' ), 'sanitize_callback' => 'sanitize_key' ),
			),
		) );
	}

	public function require_login() {
		if ( ! is_user_logged_in() ) {
			return new WP_Error( 'pfcc_login_required', __( 'Please log in.', 'pf-cc-encrypted-chat' ), array( 'status' => 401 ) );
		}
		return true;
	}

	/**
	 * Require an authenticated WordPress session and a valid enrolled-device signature.
	 *
	 * @param WP_REST_Request $request REST request.
	 * @return bool|WP_Error
	 */
	public function require_signed_device( $request ) {
		$login = $this->require_login();
		if ( is_wp_error( $login ) ) {
			return $login;
		}
		return $this->device_auth->verify( $request );
	}

	public function list_contacts() {
		return rest_ensure_response( array( 'items' => $this->contacts->list_for_user( get_current_user_id() ) ) );
	}

	public function create_contact( $request ) {
		$result = $this->contacts->request( get_current_user_id(), (int) $request->get_param( 'creator_id' ) );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( array( 'success' => true, 'data' => $result ), 201 );
	}

	/**
	 * Re-check contact and membership eligibility before opening a chat.
	 *
	 * @param WP_REST_Request $request REST request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function authorize_chat( $request ) {
		$result = $this->contacts->authorize_chat( get_current_user_id(), (int) $request['id'] );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return rest_ensure_response( array( 'success' => true, 'data' => $result ) );
	}

	public function transition( $request ) {
		$result = $this->contacts->transition( get_current_user_id(), (int) $request['id'], (string) $request->get_param( 'decision' ) );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return rest_ensure_response( array( 'success' => true, 'data' => $result ) );
	}
}
