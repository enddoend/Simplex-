<?php
/**
 * Fail-closed tests for the Restrict Content Pro membership adapter.
 *
 * Run: php tests/php/membership-adapter-test.php
 */
define( 'ABSPATH', __DIR__ . '/' );

// Minimal WordPress compatibility shim for this standalone unit test.
if ( ! function_exists( 'absint' ) ) {
	function absint( $value ) {
		return abs( (int) $value );
	}
}

$GLOBALS['pfcc_test_customer'] = null;
function rcp_get_customer_by_user_id( $user_id ) {
	return $GLOBALS['pfcc_test_customer'];
}
function pfcc_expect( $condition, $message ) {
	if ( ! $condition ) {
		fwrite( STDERR, "FAIL: {$message}\n" );
		exit( 1 );
	}
	echo "PASS: {$message}\n";
}

final class PFCC_Test_RCP_Membership {
	private $user_id;
	private $type;
	private $level_id;
	private $active;
	public function __construct( $user_id, $type, $level_id, $active ) {
		$this->user_id = $user_id;
		$this->type = $type;
		$this->level_id = $level_id;
		$this->active = $active;
	}
	public function get_user_id() { return $this->user_id; }
	public function get_object_type() { return $this->type; }
	public function get_object_id() { return $this->level_id; }
	public function is_active() { return $this->active; }
}
final class PFCC_Test_RCP_Customer {
	private $memberships;
	public function __construct( $memberships ) { $this->memberships = $memberships; }
	public function get_memberships() { return $this->memberships; }
}

require_once dirname( __DIR__, 2 ) . '/includes/class-pfcc-membership.php';
$adapter = new PFCC_Membership();

$GLOBALS['pfcc_test_customer'] = new PFCC_Test_RCP_Customer( array(
	new PFCC_Test_RCP_Membership( 7, 'membership', 21, true ),
) );
pfcc_expect( $adapter->has_active_membership_for_level( 7, 21 ), 'grants only the exact active user membership level' );
pfcc_expect( ! $adapter->has_active_membership_for_level( 7, 22 ), 'does not accept a different membership level' );
pfcc_expect( ! $adapter->has_active_membership_for_level( 8, 21 ), 'does not accept another WordPress user membership' );

$GLOBALS['pfcc_test_customer'] = new PFCC_Test_RCP_Customer( array(
	new PFCC_Test_RCP_Membership( 7, 'membership', 21, false ),
) );
pfcc_expect( ! $adapter->has_active_membership_for_level( 7, 21 ), 'rejects expired or inactive memberships' );

$GLOBALS['pfcc_test_customer'] = new PFCC_Test_RCP_Customer( array(
	new PFCC_Test_RCP_Membership( 7, 'discount', 21, true ),
) );
pfcc_expect( ! $adapter->has_active_membership_for_level( 7, 21 ), 'rejects non-membership RCP object types' );

$GLOBALS['pfcc_test_customer'] = new stdClass();
pfcc_expect( ! $adapter->has_active_membership_for_level( 7, 21 ), 'fails closed when customer API shape is unexpected' );

$GLOBALS['pfcc_test_customer'] = new PFCC_Test_RCP_Customer( array(
	new class() {
		public function get_user_id() { return 7; }
		public function get_object_type() { return 'membership'; }
		public function get_object_id() { return 21; }
		// Missing is_active() must not be interpreted as active.
	},
) );
pfcc_expect( ! $adapter->has_active_membership_for_level( 7, 21 ), 'fails closed when a membership omits required methods' );

$GLOBALS['pfcc_test_customer'] = new PFCC_Test_RCP_Customer( array(
	new class() {
		public function get_user_id() { throw new RuntimeException( 'simulated RCP failure' ); }
		public function get_object_type() { return 'membership'; }
		public function get_object_id() { return 21; }
		public function is_active() { return true; }
	},
) );
pfcc_expect( ! $adapter->has_active_membership_for_level( 7, 21 ), 'fails closed when RCP throws during membership inspection' );
pfcc_expect( ! $adapter->has_active_membership_for_level( 0, 21 ), 'rejects invalid user identifiers' );
pfcc_expect( ! $adapter->has_active_membership_for_level( 7, 0 ), 'rejects invalid membership-level identifiers' );

echo "All membership adapter tests passed.\n";
