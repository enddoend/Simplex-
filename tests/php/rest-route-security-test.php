<?php
/**
 * Verify that REST routes are registered with the intended authentication policy.
 *
 * Run: php tests/php/rest-route-security-test.php
 */
define( 'ABSPATH', __DIR__ . '/' );
define( 'PFCC_REST_NAMESPACE', 'pfcc/v1' );
class WP_REST_Server {
	const READABLE = 'GET';
	const CREATABLE = 'POST';
}
class WP_Error {
	public $code;
	public function __construct( $code ) { $this->code = $code; }
}
function is_user_logged_in() { return true; }
function __( $message, $domain = null ) { return $message; }
function is_wp_error( $value ) { return $value instanceof WP_Error; }
function register_rest_route( $namespace, $route, $args ) {
	global $pfcc_registered_routes;
	$definitions = isset( $args[0] ) && is_array( $args[0] ) ? $args : array( $args );
	foreach ( $definitions as $definition ) {
		$pfcc_registered_routes[ $namespace . '/' . ltrim( $route, '/' ) ][ $definition['methods'] ] = $definition;
	}
}
function expect_route( $condition, $message ) {
	if ( ! $condition ) {
		fwrite( STDERR, "FAIL: {$message}\n" );
		exit( 1 );
	}
	echo "PASS: {$message}\n";
}

require_once dirname( __DIR__, 2 ) . '/includes/class-pfcc-applications-rest.php';
require_once dirname( __DIR__, 2 ) . '/includes/class-pfcc-contacts-rest.php';
require_once dirname( __DIR__, 2 ) . '/includes/class-pfcc-devices-rest.php';

$pfcc_registered_routes = array();
$applications = new PFCC_Applications_REST( new stdClass(), new stdClass() );
$contacts = new PFCC_Contacts_REST( new stdClass(), new stdClass() );
$devices = new PFCC_Devices_REST( new stdClass() );
$applications->register_routes();
$contacts->register_routes();
$devices->register_routes();

$expected = array(
	'pfcc/v1/creator-applications' => array( 'POST' => 'require_signed_device' ),
	'pfcc/v1/creator-applications/me' => array( 'GET' => 'require_login' ),
	'pfcc/v1/contacts' => array( 'GET' => 'require_login', 'POST' => 'require_signed_device' ),
	'pfcc/v1/contacts/(?P<id>\\d+)/chat-access' => array( 'GET' => 'require_signed_device' ),
	'pfcc/v1/contacts/(?P<id>\\d+)/transition' => array( 'POST' => 'require_signed_device' ),
	'pfcc/v1/devices' => array( 'GET' => 'require_login' ),
	'pfcc/v1/devices/challenge' => array( 'POST' => 'require_login' ),
	'pfcc/v1/devices/register' => array( 'POST' => 'require_login' ),
	'pfcc/v1/devices/(?P<id>\\d+)/revoke' => array( 'POST' => 'require_login' ),
);

foreach ( $expected as $route => $methods ) {
	expect_route( isset( $pfcc_registered_routes[ $route ] ), "route {$route} is registered" );
	foreach ( $methods as $method => $permission ) {
		$definition = $pfcc_registered_routes[ $route ][ $method ] ?? null;
		expect_route( is_array( $definition ), "{$method} {$route} is registered" );
		$callback = $definition['permission_callback'] ?? null;
		expect_route(
			is_array( $callback ) && isset( $callback[1] ) && $permission === $callback[1],
			"{$method} {$route} uses {$permission}"
		);
	}
}

expect_route( 9 === count( $pfcc_registered_routes ), 'only the nine expected route patterns are registered' );
echo "All REST route security tests passed.\\n";
