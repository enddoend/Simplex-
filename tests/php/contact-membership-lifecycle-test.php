<?php
/**
 * Contact lifecycle membership authorization tests.
 *
 * Run: php tests/php/contact-membership-lifecycle-test.php
 */
define( 'ABSPATH', __DIR__ . '/' );
define( 'HOUR_IN_SECONDS', 3600 );
define( 'ARRAY_A', 'ARRAY_A' );

if ( ! function_exists( 'absint' ) ) {
	function absint( $value ) { return abs( (int) $value ); }
}
function __( $message, $domain = '' ) { return $message; }
function current_time( $type, $gmt = false ) { return '2026-12-16 12:00:00'; }
function get_transient( $key ) { return $GLOBALS['pfcc_transients'][ $key ] ?? false; }
function set_transient( $key, $value, $expiration ) { $GLOBALS['pfcc_transients'][ $key ] = $value; return true; }

final class WP_Error {
	private $code;
	private $message;
	private $data;
	public function __construct( $code, $message = '', $data = array() ) {
		$this->code = $code;
		$this->message = $message;
		$this->data = $data;
	}
	public function get_error_code() { return $this->code; }
}
function pfcc_contact_expect( $condition, $message ) {
	if ( ! $condition ) {
		fwrite( STDERR, "FAIL: {$message}\n" );
		exit( 1 );
	}
	echo "PASS: {$message}\n";
}

final class PFCC_Contact_Test_DB {
	public $prefix = 'wp_';
	public $insert_id = 0;
	public $creator = array( 'id' => 42, 'user_id' => 90, 'membership_level_id' => 21, 'status' => 'active' );
	public $contact = null;
	public $inserted = array();
	public $last_update = array();
	public $contact_rows = array();
	public function prepare( $query, ...$args ) {
		foreach ( $args as $arg ) {
			$replacement = is_int( $arg ) ? (string) $arg : "'" . addslashes( (string) $arg ) . "'";
			$query = preg_replace( '/%[dsf]/', $replacement, $query, 1 );
		}
		return $query;
	}
	public function get_row( $query, $output = null ) {
		if ( false !== strpos( $query, 'SELECT id, user_id, membership_level_id FROM wp_pfcc_creators' ) ) {
			return ( 'active' === $this->creator['status'] ) ? $this->creator : null;
		}
		if ( false !== strpos( $query, 'SELECT status, membership_level_id FROM wp_pfcc_creators' ) ) {
			return $this->creator;
		}
		if ( false !== strpos( $query, 'SELECT id, status FROM wp_pfcc_contacts' ) ) {
			return $this->contact;
		}
		if ( false !== strpos( $query, 'FROM wp_pfcc_contacts c INNER JOIN wp_pfcc_creators p' ) ) {
			if ( ! $this->contact ) { return null; }
			return array(
				'id' => $this->contact['id'],
				'creator_id' => 42,
				'subscriber_user_id' => 7,
				'status' => $this->contact['status'],
				'creator_user_id' => 90,
				'membership_level_id' => 21,
				'creator_status' => $this->creator['status'],
			);
		}
		return null;
	}
	public function get_results( $query, $output = null ) {
		return $this->contact_rows;
	}
	public function insert( $table, $data, $formats = null ) {
		$this->inserted = $data;
		$this->insert_id = 501;
		$this->contact = array( 'id' => 501, 'status' => $data['status'] );
		return 1;
	}
	public function update( $table, $data, $where, $formats = null, $where_formats = null ) {
		$this->last_update = $data;
		if ( $this->contact ) {
			$this->contact['status'] = $data['status'];
		}
		return 1;
	}
}

final class PFCC_Contact_Test_Membership {
	public $active = true;
	public $calls = array();
	public function has_active_membership_for_level( $user_id, $level_id ) {
		$this->calls[] = array( $user_id, $level_id );
		return $this->active && 7 === (int) $user_id && 21 === (int) $level_id;
	}
}

require_once dirname( __DIR__, 2 ) . '/includes/class-pfcc-contacts.php';
$GLOBALS['pfcc_transients'] = array();
$db = new PFCC_Contact_Test_DB();
$membership = new PFCC_Contact_Test_Membership();
$contacts = new PFCC_Contacts( $db, $membership );

$membership->active = false;
$result = $contacts->request( 7, 42 );
pfcc_contact_expect( $result instanceof WP_Error && 'pfcc_membership_required' === $result->get_error_code(), 'denies contact request without exact active membership' );

$membership->active = true;
$result = $contacts->request( 7, 42 );
pfcc_contact_expect( is_array( $result ) && 'requested' === $result['status'], 'creates request for exact active membership' );
pfcc_contact_expect( 7 === $membership->calls[1][0] && 21 === $membership->calls[1][1], 'checks subscriber against Creator-specific membership level' );

$result = $contacts->request( 90, 42 );
pfcc_contact_expect( $result instanceof WP_Error && 'pfcc_self_contact' === $result->get_error_code(), 'prevents Creator from requesting contact with own profile' );

$db->contact = array( 'id' => 501, 'status' => 'requested' );
$membership->active = false;
$result = $contacts->transition( 90, 501, 'approve' );
pfcc_contact_expect( $result instanceof WP_Error && 'pfcc_membership_required' === $result->get_error_code(), 'rechecks membership at approval and denies expired access' );

$membership->active = true;
$result = $contacts->transition( 90, 501, 'approve' );
pfcc_contact_expect( is_array( $result ) && 'approved' === $result['status'], 'allows Creator approval while exact membership remains active' );

$result = $contacts->transition( 7, 501, 'revoke' );
pfcc_contact_expect( $result instanceof WP_Error && 'pfcc_invalid_transition' === $result->get_error_code(), 'prevents Subscriber from invoking Creator-only revoke' );

$result = $contacts->transition( 90, 501, 'revoke' );
pfcc_contact_expect( is_array( $result ) && 'revoked' === $result['status'], 'allows Creator to revoke approved relationship' );


$db->contact_rows = array(
	array(
		'id' => 501,
		'creator_id' => 42,
		'subscriber_user_id' => 7,
		'status' => 'approved',
		'created_at' => '2026-12-16 10:00:00',
		'updated_at' => '2026-12-16 11:00:00',
		'approved_at' => '2026-12-16 11:00:00',
		'creator_user_id' => 90,
		'display_name' => 'Creator test',
	)
);
$db->creator['status'] = 'active';
$membership->active = true;
$listed = $contacts->list_for_user( 7 );
pfcc_contact_expect( 1 === count( $listed ) && true === $listed[0]['can_access_chat'], 'grants chat eligibility only for approved contact and active exact membership' );

$membership->active = false;
$listed = $contacts->list_for_user( 7 );
pfcc_contact_expect( false === $listed[0]['can_access_chat'], 'removes chat eligibility immediately when membership expires' );

$membership->active = true;
$db->creator['status'] = 'paused';
$listed = $contacts->list_for_user( 7 );
pfcc_contact_expect( false === $listed[0]['can_access_chat'], 'removes chat eligibility when Creator profile is no longer active' );

$db->creator['status'] = 'active';
$db->contact_rows[0]['status'] = 'revoked';
$listed = $contacts->list_for_user( 7 );
pfcc_contact_expect( false === $listed[0]['can_access_chat'], 'revoked contact cannot regain chat eligibility from active membership alone' );


$db->contact = array( 'id' => 501, 'status' => 'approved' );
$db->creator['status'] = 'active';
$membership->active = true;
$result = $contacts->authorize_chat( 7, 501 );
pfcc_contact_expect( is_array( $result ) && true === $result['allowed'], 'authorizes approved Subscriber chat with current exact membership' );

$result = $contacts->authorize_chat( 90, 501 );
pfcc_contact_expect( is_array( $result ) && true === $result['allowed'], 'authorizes the matching Creator participant' );

$result = $contacts->authorize_chat( 999, 501 );
pfcc_contact_expect( $result instanceof WP_Error && 'pfcc_forbidden' === $result->get_error_code(), 'denies chat access to a non-participant' );

$membership->active = false;
$result = $contacts->authorize_chat( 7, 501 );
pfcc_contact_expect( $result instanceof WP_Error && 'pfcc_membership_required' === $result->get_error_code(), 'rechecks membership at chat entry and denies expired membership' );

$membership->active = true;
$db->creator['status'] = 'paused';
$result = $contacts->authorize_chat( 7, 501 );
pfcc_contact_expect( $result instanceof WP_Error && 'pfcc_creator_unavailable' === $result->get_error_code(), 'denies chat entry when Creator profile is inactive' );

$db->creator['status'] = 'active';
$db->contact['status'] = 'revoked';
$result = $contacts->authorize_chat( 7, 501 );
pfcc_contact_expect( $result instanceof WP_Error && 'pfcc_contact_not_approved' === $result->get_error_code(), 'denies chat entry after contact relationship is revoked' );

$db->contact = null;
$result = $contacts->authorize_chat( 7, 501 );
pfcc_contact_expect( $result instanceof WP_Error && 'pfcc_contact_not_found' === $result->get_error_code(), 'denies chat entry for unknown contact IDs' );

echo "All contact lifecycle membership tests passed.\n";
