<?php
/**
 * Verifies signed requests from enrolled browser devices.
 *
 * Contact mutation routes use this verifier after the browser client signs
 * each request with its enrolled P-256 key.
 *
 * @package PFCC_Encrypted_Chat
 */
if ( ! defined( 'ABSPATH' ) ) { exit; }

final class PFCC_Device_Auth {
	private $db;
	private $clock_skew = 300;

	public function __construct( $db ) { $this->db = $db; }

	private function b64url_decode( $value ) {
		if ( ! is_string( $value ) || 1 !== preg_match( '/\A[A-Za-z0-9_-]+\z/', $value ) ) { return false; }
		return base64_decode( strtr( $value, '-_', '+/' ) . str_repeat( '=', ( 4 - strlen( $value ) % 4 ) % 4 ), true );
	}
	private function der_length( $length ) {
		if ( $length < 128 ) { return chr( $length ); }
		$bytes = ltrim( pack( 'N', $length ), "\0" );
		return chr( 128 | strlen( $bytes ) ) . $bytes;
	}
	private function der_integer( $bytes ) {
		$bytes = ltrim( $bytes, "\0" );
		if ( '' === $bytes ) { $bytes = "\0"; }
		if ( ord( $bytes[0] ) & 128 ) { $bytes = "\0" . $bytes; }
		return "\x02" . $this->der_length( strlen( $bytes ) ) . $bytes;
	}
	private function raw_to_der( $raw ) {
		if ( ! is_string( $raw ) || 64 !== strlen( $raw ) ) { return false; }
		$body = $this->der_integer( substr( $raw, 0, 32 ) ) . $this->der_integer( substr( $raw, 32, 32 ) );
		return "\x30" . $this->der_length( strlen( $body ) ) . $body;
	}
	private function public_pem( $jwk ) {
		$x = $this->b64url_decode( $jwk['x'] ?? '' );
		$y = $this->b64url_decode( $jwk['y'] ?? '' );
		if ( 'EC' !== ( $jwk['kty'] ?? '' ) || 'P-256' !== ( $jwk['crv'] ?? '' ) || false === $x || false === $y || 32 !== strlen( $x ) || 32 !== strlen( $y ) ) { return false; }
		$spki = hex2bin( '3059301306072A8648CE3D020106082A8648CE3D030107034200' ) . "\x04" . $x . $y;
		return "-----BEGIN PUBLIC KEY-----\n" . chunk_split( base64_encode( $spki ), 64, "\n" ) . "-----END PUBLIC KEY-----";
	}

	/**
	 * Remove expired replay-protection entries. Scheduled daily by the plugin.
	 *
	 * @return void
	 */
	public static function cleanup_expired_nonces() {
		global $wpdb;
		$table = $wpdb->prefix . 'pfcc_device_nonces';
		$wpdb->query( "DELETE FROM {$table} WHERE expires_at < UTC_TIMESTAMP()" );
	}

	/** Verify a request and atomically consume its nonce. */
	public function verify( $request ) {
		if ( ! is_user_logged_in() ) { return new WP_Error( 'pfcc_login_required', __( 'Please log in.', 'pf-cc-encrypted-chat' ), array( 'status' => 401 ) ); }
		$uuid = strtolower( (string) $request->get_header( 'x-pfcc-device' ) );
		$timestamp_raw = (string) $request->get_header( 'x-pfcc-timestamp' );
		$nonce = (string) $request->get_header( 'x-pfcc-nonce' );
		$body_hash = (string) $request->get_header( 'x-pfcc-body-sha256' );
		$signature = $this->b64url_decode( $request->get_header( 'x-pfcc-signature' ) );
		$nonce_bytes = $this->b64url_decode( $nonce );
		if ( 1 !== preg_match( '/\A[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/i', $uuid ) ||
			1 !== preg_match( '/\A[0-9]{1,12}\z/', $timestamp_raw ) ||
			1 !== preg_match( '/\A[A-Za-z0-9_-]{32}\z/', $nonce ) || false === $nonce_bytes || 24 !== strlen( $nonce_bytes ) ||
			1 !== preg_match( '/\A[A-Za-z0-9_-]{43}\z/', $body_hash ) || false === $signature ) {
			return new WP_Error( 'pfcc_device_auth_headers', __( 'Signed device request headers are missing or invalid.', 'pf-cc-encrypted-chat' ), array( 'status' => 401 ) );
		}
		$timestamp = (int) $timestamp_raw;
		if ( abs( time() - $timestamp ) > $this->clock_skew ) { return new WP_Error( 'pfcc_device_auth_expired', __( 'The signed request has expired. Try again.', 'pf-cc-encrypted-chat' ), array( 'status' => 401 ) ); }
		$body = (string) $request->get_body();
		$actual_hash = rtrim( strtr( base64_encode( hash( 'sha256', $body, true ) ), '+/', '-_' ), '=' );
		if ( ! hash_equals( $actual_hash, $body_hash ) ) { return new WP_Error( 'pfcc_device_auth_body', __( 'The signed request body does not match.', 'pf-cc-encrypted-chat' ), array( 'status' => 401 ) ); }
		$route = (string) $request->get_route();
		$method = strtoupper( (string) $request->get_method() );
		$canonical = implode( "\n", array( 'PFCC1', $method, $route, $timestamp_raw, $nonce, $body_hash ) );
		$devices = $this->db->prefix . 'pfcc_devices';
		$device = $this->db->get_row( $this->db->prepare( "SELECT id, public_key FROM {$devices} WHERE user_id = %d AND device_uuid = %s AND status = 'active' LIMIT 1", get_current_user_id(), $uuid ), ARRAY_A );
		if ( ! is_array( $device ) ) { return new WP_Error( 'pfcc_device_auth_revoked', __( 'This browser is not an active registered device.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) ); }
		$jwk = json_decode( $device['public_key'], true );
		$pem = is_array( $jwk ) ? $this->public_pem( $jwk ) : false;
		$der = $this->raw_to_der( $signature );
		$key = false !== $pem ? openssl_pkey_get_public( $pem ) : false;
		if ( false === $key || false === $der || 1 !== openssl_verify( $canonical, $der, $key, OPENSSL_ALGO_SHA256 ) ) {
			return new WP_Error( 'pfcc_device_auth_signature', __( 'The browser device signature is invalid.', 'pf-cc-encrypted-chat' ), array( 'status' => 403 ) );
		}
		$nonces = $this->db->prefix . 'pfcc_device_nonces';
		$inserted = $this->db->insert( $nonces, array(
			'device_id' => (int) $device['id'], 'nonce_value' => $nonce,
			'expires_at' => gmdate( 'Y-m-d H:i:s', $timestamp + $this->clock_skew ),
			'created_at' => current_time( 'mysql', true ),
		), array( '%d', '%s', '%s', '%s' ) );
		if ( false === $inserted ) {
			return new WP_Error( 'pfcc_device_auth_replay', __( 'This signed request has already been used.', 'pf-cc-encrypted-chat' ), array( 'status' => 409 ) );
		}
		$this->db->update( $devices, array( 'last_seen_at' => current_time( 'mysql', true ) ), array( 'id' => (int) $device['id'] ), array( '%s' ), array( '%d' ) );
		return true;
	}
}
