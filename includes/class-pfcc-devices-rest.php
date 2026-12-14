<?php
/**
 * Browser device enrollment using a one-time challenge and P-256 signature.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class PFCC_Devices_REST {
	private $db;

	public function __construct( $db ) {
		$this->db = $db;
	}

	public function register_routes() {
		register_rest_route( PFCC_REST_NAMESPACE, '/devices', array(
			'methods' => WP_REST_Server::READABLE,
			'callback' => array( $this, 'list_devices' ),
			'permission_callback' => array( $this, 'require_login' ),
		) );
		register_rest_route( PFCC_REST_NAMESPACE, '/devices/challenge', array(
			'methods' => WP_REST_Server::CREATABLE,
			'callback' => array( $this, 'challenge' ),
			'permission_callback' => array( $this, 'require_login' ),
			'args' => array( 'device_uuid' => array( 'required' => true, 'type' => 'string' ) ),
		) );
		register_rest_route( PFCC_REST_NAMESPACE, '/devices/register', array(
			'methods' => WP_REST_Server::CREATABLE,
			'callback' => array( $this, 'enroll' ),
			'permission_callback' => array( $this, 'require_login' ),
		) );
		register_rest_route( PFCC_REST_NAMESPACE, '/devices/(?P<id>\d+)/revoke', array(
			'methods' => WP_REST_Server::CREATABLE,
			'callback' => array( $this, 'revoke' ),
			'permission_callback' => array( $this, 'require_login' ),
		) );
	}

	public function require_login() {
		if ( ! is_user_logged_in() ) {
			return new WP_Error( 'pfcc_login_required', __( 'Please log in.', 'pf-cc-encrypted-chat' ), array( 'status' => 401 ) );
		}
		return true;
	}

	private function valid_uuid( $uuid ) {
		return is_string( $uuid ) && 1 === preg_match( '/\A[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/i', $uuid );
	}

	private function b64url_decode( $value ) {
		if ( ! is_string( $value ) || 1 !== preg_match( '/\A[A-Za-z0-9_-]+\z/', $value ) ) {
			return false;
		}
		$decoded = base64_decode( strtr( $value, '-_', '+/' ) . str_repeat( '=', ( 4 - strlen( $value ) % 4 ) % 4 ), true );
		return false === $decoded ? false : $decoded;
	}

	private function der_length( $length ) {
		if ( $length < 128 ) {
			return chr( $length );
		}
		$bytes = ltrim( pack( 'N', $length ), "\0" );
		return chr( 128 | strlen( $bytes ) ) . $bytes;
	}

	private function der_integer( $bytes ) {
		$bytes = ltrim( $bytes, "\0" );
		if ( '' === $bytes ) {
			$bytes = "\0";
		}
		if ( ord( $bytes[0] ) & 128 ) {
			$bytes = "\0" . $bytes;
		}
		return "\x02" . $this->der_length( strlen( $bytes ) ) . $bytes;
	}

	private function raw_signature_to_der( $signature ) {
		if ( ! is_string( $signature ) || 64 !== strlen( $signature ) ) {
			return false;
		}
		$body = $this->der_integer( substr( $signature, 0, 32 ) ) . $this->der_integer( substr( $signature, 32, 32 ) );
		return "\x30" . $this->der_length( strlen( $body ) ) . $body;
	}

	private function public_key_from_jwk( $jwk ) {
		if ( ! is_array( $jwk ) || 'EC' !== ( $jwk['kty'] ?? '' ) || 'P-256' !== ( $jwk['crv'] ?? '' ) ) {
			return false;
		}
		$x = $this->b64url_decode( $jwk['x'] ?? '' );
		$y = $this->b64url_decode( $jwk['y'] ?? '' );
		if ( false === $x || false === $y || 32 !== strlen( $x ) || 32 !== strlen( $y ) ) {
			return false;
		}
		$point = "\x04" . $x . $y;
		$spki = hex2bin( '3059301306072A8648CE3D020106082A8648CE3D030107034200' ) . $point;
		return "-----BEGIN PUBLIC KEY-----\n" . chunk_split( base64_encode( $spki ), 64, "\n" ) . "-----END PUBLIC KEY-----";
	}

	public function list_devices() {
		$table = $this->db->prefix . 'pfcc_devices';
		$rows = $this->db->get_results( $this->db->prepare( "SELECT id, device_uuid, status, created_at, last_seen_at, revoked_at FROM {$table} WHERE user_id = %d ORDER BY created_at DESC LIMIT 100", get_current_user_id() ), ARRAY_A );
		return rest_ensure_response( array( 'items' => is_array( $rows ) ? $rows : array() ) );
	}

	public function challenge( $request ) {
		$uuid = strtolower( sanitize_text_field( (string) $request->get_param( 'device_uuid' ) ) );
		if ( ! $this->valid_uuid( $uuid ) ) {
			return new WP_Error( 'pfcc_invalid_device', __( 'A valid device UUID is required.', 'pf-cc-encrypted-chat' ), array( 'status' => 400 ) );
		}
		$user_id = get_current_user_id();
		$rate_key = 'pfcc_device_ch_rate_' . $user_id;
		$rate_count = (int) get_transient( $rate_key );
		if ( $rate_count >= 20 ) {
			return new WP_Error( 'pfcc_device_rate_limited', __( 'Too many device challenges. Please try again later.', 'pf-cc-encrypted-chat' ), array( 'status' => 429 ) );
		}
		set_transient( $rate_key, $rate_count + 1, 10 * MINUTE_IN_SECONDS );
		$challenge = rtrim( strtr( base64_encode( random_bytes( 32 ) ), '+/', '-_' ), '=' );
		$table = $this->db->prefix . 'pfcc_device_challenges';
		$expires = gmdate( 'Y-m-d H:i:s', time() + 300 );
		$created = current_time( 'mysql', true );
		$saved = $this->db->replace( $table, array( 'user_id' => $user_id, 'device_uuid' => $uuid, 'challenge_value' => $challenge, 'expires_at' => $expires, 'created_at' => $created ), array( '%d', '%s', '%s', '%s', '%s' ) );
		if ( false === $saved ) {
			return new WP_Error( 'pfcc_challenge_save_failed', __( 'The device challenge could not be saved.', 'pf-cc-encrypted-chat' ), array( 'status' => 500 ) );
		}
		return rest_ensure_response( array( 'challenge' => $challenge, 'expires_in' => 300, 'signed_message' => $challenge . "\n" . $uuid ) );
	}

	public function enroll( $request ) {
		$params = $request->get_json_params();
		$uuid = strtolower( sanitize_text_field( (string) ( $params['device_uuid'] ?? '' ) ) );
		$jwk = $params['public_jwk'] ?? null;
		$signature = $this->b64url_decode( $params['signature'] ?? '' );
		if ( ! $this->valid_uuid( $uuid ) || ! is_array( $jwk ) || false === $signature ) {
			return new WP_Error( 'pfcc_invalid_device_proof', __( 'The device registration proof is invalid.', 'pf-cc-encrypted-chat' ), array( 'status' => 400 ) );
		}
		$user_id = get_current_user_id();
		$challenge_table = $this->db->prefix . 'pfcc_device_challenges';
		$challenge_record = $this->db->get_row( $this->db->prepare( "SELECT challenge_value, expires_at FROM {$challenge_table} WHERE user_id = %d AND device_uuid = %s LIMIT 1", $user_id, $uuid ), ARRAY_A );
		if ( ! is_array( $challenge_record ) || empty( $challenge_record['challenge_value'] ) || empty( $challenge_record['expires_at'] ) || strtotime( $challenge_record['expires_at'] . ' UTC' ) < time() ) {
			return new WP_Error( 'pfcc_challenge_expired', __( 'Request a new device challenge and try again.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
		}
		$challenge = (string) $challenge_record['challenge_value'];
		$public_pem = $this->public_key_from_jwk( $jwk );
		$der_signature = $this->raw_signature_to_der( $signature );
		if ( false === $public_pem || false === $der_signature ) {
			return new WP_Error( 'pfcc_invalid_device_key', __( 'Only valid P-256 public keys and 64-byte signatures are accepted.', 'pf-cc-encrypted-chat' ), array( 'status' => 400 ) );
		}
		$public_key = openssl_pkey_get_public( $public_pem );
		if ( false === $public_key || 1 !== openssl_verify( $challenge . "\n" . $uuid, $der_signature, $public_key, OPENSSL_ALGO_SHA256 ) ) {
			return new WP_Error( 'pfcc_device_signature_failed', __( 'The device signature could not be verified.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) );
		}
		$consumed = $this->db->delete( $challenge_table, array( 'user_id' => $user_id, 'device_uuid' => $uuid, 'challenge_value' => $challenge, 'expires_at' => $challenge_record['expires_at'] ), array( '%d', '%s', '%s', '%s' ) );
		if ( 1 !== (int) $consumed ) {
			return new WP_Error( 'pfcc_challenge_replayed', __( 'This device challenge has already been used. Request a new challenge.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
		}
		$table = $this->db->prefix . 'pfcc_devices';
		$existing = $this->db->get_row( $this->db->prepare( "SELECT id, user_id, status FROM {$table} WHERE device_uuid = %s LIMIT 1", $uuid ), ARRAY_A );
		$now = current_time( 'mysql', true );
		$encoded_jwk = wp_json_encode( array( 'kty' => 'EC', 'crv' => 'P-256', 'x' => $jwk['x'], 'y' => $jwk['y'] ) );
		if ( $existing ) {
			if ( (int) $existing['user_id'] !== $user_id ) {
				return new WP_Error( 'pfcc_device_owned', __( 'This device identifier is already registered to another account.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
			}
			$updated = $this->db->update( $table, array( 'public_key' => $encoded_jwk, 'status' => 'active', 'last_seen_at' => $now, 'revoked_at' => null ), array( 'id' => (int) $existing['id'], 'user_id' => $user_id ), array( '%s', '%s', '%s', '%s' ), array( '%d', '%d' ) );
			if ( false === $updated ) {
				return new WP_Error( 'pfcc_device_save_failed', __( 'The device could not be registered.', 'pf-cc-encrypted-chat' ), array( 'status' => 500 ) );
			}
			return rest_ensure_response( array( 'id' => (int) $existing['id'], 'device_uuid' => $uuid, 'status' => 'active' ) );
		}
		$inserted = $this->db->insert( $table, array( 'user_id' => $user_id, 'device_uuid' => $uuid, 'public_key' => $encoded_jwk, 'status' => 'active', 'created_at' => $now, 'last_seen_at' => $now ), array( '%d', '%s', '%s', '%s', '%s', '%s' ) );
		if ( false === $inserted ) {
			return new WP_Error( 'pfcc_device_save_failed', __( 'The device could not be registered.', 'pf-cc-encrypted-chat' ), array( 'status' => 500 ) );
		}
		return new WP_REST_Response( array( 'id' => (int) $this->db->insert_id, 'device_uuid' => $uuid, 'status' => 'active' ), 201 );
	}

	public function revoke( $request ) {
		$id = absint( $request['id'] );
		$table = $this->db->prefix . 'pfcc_devices';
		$updated = $this->db->update( $table, array( 'status' => 'revoked', 'revoked_at' => current_time( 'mysql', true ) ), array( 'id' => $id, 'user_id' => get_current_user_id(), 'status' => 'active' ), array( '%s', '%s' ), array( '%d', '%d', '%s' ) );
		if ( false === $updated ) {
			return new WP_Error( 'pfcc_device_revoke_failed', __( 'The device could not be revoked.', 'pf-cc-encrypted-chat' ), array( 'status' => 500 ) );
		}
		if ( 0 === (int) $updated ) {
			return new WP_Error( 'pfcc_device_not_found', __( 'The active device was not found for this account.', 'pf-cc-encrypted-chat' ), array( 'status' => 404 ) );
		}
		return rest_ensure_response( array( 'id' => $id, 'status' => 'revoked' ) );
	}
}
