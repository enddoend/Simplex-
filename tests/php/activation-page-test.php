<?php
/**
 * Activation page setup tests.
 *
 * Run: php tests/php/activation-page-test.php
 */
define( 'ABSPATH', __DIR__ . '/' );
define( 'OBJECT', 'OBJECT' );

class WP_Error {
	private $message;
	public function __construct( $message ) { $this->message = $message; }
	public function get_error_message() { return $this->message; }
}

$GLOBALS['pfcc_test_options'] = array();
$GLOBALS['pfcc_test_pages'] = array();
$GLOBALS['pfcc_next_page_id'] = 100;
$GLOBALS['pfcc_insert_error'] = false;

function absint( $value ) { return abs( (int) $value ); }
function get_option( $key, $default = false ) { return $GLOBALS['pfcc_test_options'][ $key ] ?? $default; }
function update_option( $key, $value, $autoload = null ) { $GLOBALS['pfcc_test_options'][ $key ] = $value; return true; }
function delete_option( $key ) { unset( $GLOBALS['pfcc_test_options'][ $key ] ); return true; }
function get_post( $id ) { return $GLOBALS['pfcc_test_pages'][ (int) $id ] ?? null; }
function get_page_by_path( $slug, $output = OBJECT, $post_type = 'page' ) {
	foreach ( $GLOBALS['pfcc_test_pages'] as $page ) {
		if ( $page->post_name === $slug && $page->post_type === $post_type && 'trash' !== $page->post_status ) {
			return $page;
		}
	}
	return null;
}
function has_shortcode( $content, $tag ) { return false !== strpos( $content, '[' . $tag ); }
function wp_insert_post( $postarr, $wp_error = false ) {
	if ( $GLOBALS['pfcc_insert_error'] ) {
		return new WP_Error( 'simulated insert failure' );
	}
	$id = ++$GLOBALS['pfcc_next_page_id'];
	$slug = $postarr['post_name'];
	foreach ( $GLOBALS['pfcc_test_pages'] as $page ) {
		if ( $page->post_name === $slug ) {
			$slug .= '-' . $id;
			break;
		}
	}
	$page = (object) array_merge( $postarr, array( 'ID' => $id, 'post_name' => $slug ) );
	$GLOBALS['pfcc_test_pages'][ $id ] = $page;
	return $id;
}
function wp_update_post( $postarr, $wp_error = false ) {
	$id = (int) $postarr['ID'];
	if ( ! isset( $GLOBALS['pfcc_test_pages'][ $id ] ) ) {
		return new WP_Error( 'missing page' );
	}
	foreach ( $postarr as $key => $value ) {
		$GLOBALS['pfcc_test_pages'][ $id ]->$key = $value;
	}
	return $id;
}
function is_wp_error( $value ) { return $value instanceof WP_Error; }
function sanitize_text_field( $value ) { return trim( strip_tags( $value ) ); }
function __( $message, $domain = null ) { return $message; }
function expect_page( $condition, $message ) {
	if ( ! $condition ) {
		fwrite( STDERR, "FAIL: {$message}\n" );
		exit( 1 );
	}
	echo "PASS: {$message}\n";
}

require_once dirname( __DIR__, 2 ) . '/includes/class-pfcc-activation.php';

PFCC_Activation::ensure_chat_page();
$page_id = get_option( PFCC_Activation::PAGE_OPTION );
$page = get_post( $page_id );
expect_page( $page && 'page' === $page->post_type, 'activation creates a WordPress page' );
expect_page( 'VIP CHAT' === $page->post_title, 'page title is VIP CHAT' );
expect_page( 'publish' === $page->post_status, 'VIP CHAT page is published' );
expect_page( '[pf_cc_chat]' === $page->post_content, 'page contains the actual dashboard shortcode' );
expect_page( 'vip-chat' === $page->post_name, 'page uses the VIP CHAT slug' );

PFCC_Activation::ensure_chat_page();
expect_page( 1 === count( $GLOBALS['pfcc_test_pages'] ), 'repeated activation does not create a duplicate page' );

$GLOBALS['pfcc_test_options'] = array();
$GLOBALS['pfcc_test_pages'] = array(
	7 => (object) array(
		'ID' => 7,
		'post_type' => 'page',
		'post_status' => 'draft',
		'post_title' => 'Old title',
		'post_name' => 'vip-chat',
		'post_content' => '[pf_cc_chat]',
	),
);
PFCC_Activation::ensure_chat_page();
expect_page( 7 === get_option( PFCC_Activation::PAGE_OPTION ), 'existing VIP CHAT shortcode page is reused' );
expect_page( 'publish' === $GLOBALS['pfcc_test_pages'][7]->post_status, 'matching draft page is published' );
expect_page( 'VIP CHAT' === $GLOBALS['pfcc_test_pages'][7]->post_title, 'matching page title is normalized' );

$GLOBALS['pfcc_test_options'] = array( PFCC_Activation::PAGE_OPTION => 9 );
$GLOBALS['pfcc_test_pages'] = array(
	9 => (object) array(
		'ID' => 9,
		'post_type' => 'page',
		'post_status' => 'draft',
		'post_title' => 'Old VIP CHAT title',
		'post_name' => 'vip-chat',
		'post_content' => 'Custom introduction retained.',
	),
);
PFCC_Activation::ensure_chat_page();
expect_page( 'publish' === $GLOBALS['pfcc_test_pages'][9]->post_status, 'saved VIP CHAT page is republished on reactivation' );
expect_page( 'VIP CHAT' === $GLOBALS['pfcc_test_pages'][9]->post_title, 'saved VIP CHAT page title is repaired' );
expect_page( false !== strpos( $GLOBALS['pfcc_test_pages'][9]->post_content, 'Custom introduction retained.' ), 'saved VIP CHAT custom content is preserved' );
expect_page( has_shortcode( $GLOBALS['pfcc_test_pages'][9]->post_content, 'pf_cc_chat' ), 'missing dashboard shortcode is restored on the saved page' );

$GLOBALS['pfcc_test_options'] = array();
$GLOBALS['pfcc_test_pages'] = array(
	8 => (object) array(
		'ID' => 8,
		'post_type' => 'page',
		'post_status' => 'publish',
		'post_title' => 'My unrelated page',
		'post_name' => 'vip-chat',
		'post_content' => 'Do not overwrite this page.',
	),
);
PFCC_Activation::ensure_chat_page();
expect_page( 'Do not overwrite this page.' === $GLOBALS['pfcc_test_pages'][8]->post_content, 'an unrelated existing page is not overwritten' );
$new_id = get_option( PFCC_Activation::PAGE_OPTION );
expect_page( $new_id && $new_id !== 8, 'a separate VIP CHAT page is created when the slug is occupied' );

$GLOBALS['pfcc_test_options'] = array();
$GLOBALS['pfcc_test_pages'] = array();
$GLOBALS['pfcc_insert_error'] = true;
PFCC_Activation::ensure_chat_page();
expect_page( 'simulated insert failure' === get_option( PFCC_Activation::NOTICE_OPTION ), 'page creation failure is stored for an admin notice without throwing' );

$GLOBALS['pfcc_test_options'] = array();
$GLOBALS['pfcc_test_pages'] = array();
$GLOBALS['pfcc_insert_error'] = false;
PFCC_Activation::maybe_upgrade_chat_page();
expect_page( get_option( PFCC_Activation::PAGE_SETUP_VERSION_OPTION ) === PFCC_Activation::PAGE_SETUP_VERSION, 'upgrade repair records completion after successful page setup' );
expect_page( get_post( get_option( PFCC_Activation::PAGE_OPTION ) ) !== null, 'upgrade repair creates VIP CHAT without plugin reactivation' );

$GLOBALS['pfcc_test_options'] = array();
$GLOBALS['pfcc_test_pages'] = array();
$GLOBALS['pfcc_insert_error'] = true;
PFCC_Activation::maybe_upgrade_chat_page();
expect_page( ! get_option( PFCC_Activation::PAGE_SETUP_VERSION_OPTION, '' ), 'failed upgrade repair is not marked complete and can retry' );

echo "All activation page tests passed.\n";
