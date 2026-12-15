<?php
/**
 * Focused integration tests for the signed-device request verifier.
 *
 * Run: php tests/php/device-auth-test.php
 */
define( 'ABSPATH', __DIR__ . '/' );
define( 'ARRAY_A', 'ARRAY_A' );
class WP_Error {
	public $code; public $message; public $data;
	public function __construct( $code, $message = '', $data = array() ) { $this->code = $code; $this->message = $message; $this->data = $data; }
}
function __( $message, $domain = null ) { return $message; }
function is_user_logged_in() { return true; }
function get_current_user_id() { return 77; }
function current_time( $type, $gmt = false ) { return gmdate( 'Y-m-d H:i:s' ); }
function expect( $condition, $message ) { if ( ! $condition ) { fwrite( STDERR, "FAIL: {$message}\n" ); exit( 1 ); } echo "PASS: {$message}\n"; }
function b64u( $value ) { return rtrim( strtr( base64_encode( $value ), '+/', '-_' ), '=' ); }
function der_to_raw( $der ) {
	$offset = 2;
	if ( 0x81 === ord( $der[1] ) ) { $offset = 3; }
	$values = array();
	for ( $i = 0; $i < 2; $i++ ) {
		if ( 0x02 !== ord( $der[$offset] ) ) { throw new RuntimeException( 'Invalid DER integer.' ); }
		$length = ord( $der[$offset + 1] ); $offset += 2;
		$value = substr( $der, $offset, $length ); $offset += $length;
		$value = ltrim( $value, "\0" ); $values[] = str_pad( $value, 32, "\0", STR_PAD_LEFT );
	}
	return $values[0] . $values[1];
}
class MockPFCCDB {
	public $prefix = 'wp_'; public $nonces = array(); public $device;
	public function __construct( $jwk ) { $this->device = array( 'id' => 9, 'public_key' => wp_json_encode( $jwk ) ); }
	public function prepare( $sql, ...$args ) { return array( $sql, $args ); }
	public function get_row( $prepared, $format ) { return $this->device; }
	public function insert( $table, $data, $formats = null ) {
		$key = $data['device_id'] . ':' . $data['nonce_value'];
		if ( isset( $this->nonces[$key] ) ) { return false; }
		$this->nonces[$key] = $data; return 1;
	}
	public function update( $table, $data, $where, $formats = null, $where_formats = null ) { return 1; }
}
function wp_json_encode( $value ) { return json_encode( $value ); }
class MockPFCCRequest {
	private $headers; private $body; private $route; private $method;
	public function __construct( $headers, $body, $route = '/pfcc/v1/contacts', $method = 'POST' ) { $this->headers = $headers; $this->body = $body; $this->route = $route; $this->method = $method; }
	public function get_header( $name ) { return $this->headers[strtolower( $name )] ?? ''; }
	public function get_body() { return $this->body; }
	public function get_route() { return $this->route; }
	public function get_method() { return $this->method; }
}
$key = openssl_pkey_new( array( 'private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1' ) );
expect( false !== $key, 'OpenSSL can generate a P-256 test key' );
$details = openssl_pkey_get_details( $key );
// JWK EC coordinates are fixed-width unsigned big-endian integers. Some
// OpenSSL/PHP combinations may omit leading zero octets in key details.
$x = str_pad( $details['ec']['x'], 32, "\\0", STR_PAD_LEFT );
$y = str_pad( $details['ec']['y'], 32, "\\0", STR_PAD_LEFT );
$jwk = array( 'kty' => 'EC', 'crv' => 'P-256', 'x' => b64u( $x ), 'y' => b64u( $y ) );
$db = new MockPFCCDB( $jwk );
require_once dirname( __DIR__, 2 ) . '/includes/class-pfcc-device-auth.php';
$auth = new PFCC_Device_Auth( $db );
$uuid = '123e4567-e89b-42d3-a456-426614174000';
function signed_request( $key, $uuid, $body, $nonce, $route = '/pfcc/v1/contacts', $timestamp = null ) {
	$timestamp = null === $timestamp ? time() : $timestamp;
	$hash = b64u( hash( 'sha256', $body, true ) );
	$canonical = implode( "\n", array( 'PFCC1', 'POST', $route, (string) $timestamp, $nonce, $hash ) );
	openssl_sign( $canonical, $der, $key, OPENSSL_ALGO_SHA256 );
	return new MockPFCCRequest( array(
		'x-pfcc-device' => $uuid, 'x-pfcc-timestamp' => (string) $timestamp,
		'x-pfcc-nonce' => $nonce, 'x-pfcc-body-sha256' => $hash,
		'x-pfcc-signature' => b64u( der_to_raw( $der ) ),
	), $body, $route );
}
$body = '{"creator_id":42}';
$nonce = b64u( random_bytes( 24 ) );
$valid_signature_result = $auth->verify( signed_request( $key, $uuid, $body, $nonce ) );
expect( true === $valid_signature_result, 'valid active-device signature is accepted' . ( $valid_signature_result instanceof WP_Error ? ' (rejected: ' . $valid_signature_result->code . ')' : ' (returned ' . gettype( $valid_signature_result ) . ')' ) );
$replay = $auth->verify( signed_request( $key, $uuid, $body, $nonce ) );
expect( $replay instanceof WP_Error && 'pfcc_device_auth_replay' === $replay->code, 'reused nonce is rejected' );
$changed = signed_request( $key, $uuid, $body, b64u( random_bytes( 24 ) ) );
$changed_body = new MockPFCCRequest( array(
	'x-pfcc-device' => $uuid,
	'x-pfcc-timestamp' => $changed->get_header( 'x-pfcc-timestamp' ),
	'x-pfcc-nonce' => $changed->get_header( 'x-pfcc-nonce' ),
	'x-pfcc-body-sha256' => $changed->get_header( 'x-pfcc-body-sha256' ),
	'x-pfcc-signature' => $changed->get_header( 'x-pfcc-signature' ),
), '{"creator_id":43}' );
$result = $auth->verify( $changed_body );
expect( $result instanceof WP_Error && 'pfcc_device_auth_body' === $result->code, 'body tampering is rejected before signature verification' );
$expired = $auth->verify( signed_request( $key, $uuid, $body, b64u( random_bytes( 24 ) ), '/pfcc/v1/contacts', time() - 600 ) );
expect( $expired instanceof WP_Error && 'pfcc_device_auth_expired' === $expired->code, 'expired signed request is rejected' );
$short_nonce = $auth->verify( signed_request( $key, $uuid, $body, b64u( random_bytes( 16 ) ) ) );
expect( $short_nonce instanceof WP_Error && 'pfcc_device_auth_headers' === $short_nonce->code, 'nonces shorter than 24 random bytes are rejected' );
$route_signed = signed_request( $key, $uuid, $body, b64u( random_bytes( 24 ) ) );
$route_headers = array();
foreach ( array( 'x-pfcc-device', 'x-pfcc-timestamp', 'x-pfcc-nonce', 'x-pfcc-body-sha256', 'x-pfcc-signature' ) as $header ) {
	$route_headers[$header] = $route_signed->get_header( $header );
}
$wrong_route = $auth->verify( new MockPFCCRequest( $route_headers, $body, '/pfcc/v1/contacts/99/transition' ) );
expect( $wrong_route instanceof WP_Error && 'pfcc_device_auth_signature' === $wrong_route->code, 'route substitution invalidates the signature' );
$bad_headers = $route_headers;
$bad_headers['x-pfcc-nonce'] = b64u( random_bytes( 24 ) );
$bad_headers['x-pfcc-signature'] = b64u( random_bytes( 64 ) );
$bad_signature = $auth->verify( new MockPFCCRequest( $bad_headers, $body ) );
expect( $bad_signature instanceof WP_Error && 'pfcc_device_auth_signature' === $bad_signature->code, 'invalid P-256 signature is rejected' );
$db->device = null;
$revoked = $auth->verify( signed_request( $key, $uuid, $body, b64u( random_bytes( 24 ) ) ) );
expect( $revoked instanceof WP_Error && 'pfcc_device_auth_revoked' === $revoked->code, 'unknown or revoked device is rejected' );
echo "All signed-device verifier tests passed.\n";
