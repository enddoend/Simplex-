<?php
/**
 * Plugin Name: pF CC Encrypted Chat
 * Description: WordPress account, Creator membership and contact-control foundation for a browser-based encrypted chat client.
 * Version: 0.18.0
 * Requires at least: 6.5
 * Requires PHP: 8.1
 * Text Domain: pf-cc-encrypted-chat
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'PFCC_VERSION', '0.18.0' );
define( 'PFCC_FILE', __FILE__ );
define( 'PFCC_PATH', plugin_dir_path( __FILE__ ) );
define( 'PFCC_URL', plugin_dir_url( __FILE__ ) );
define( 'PFCC_REST_NAMESPACE', 'pfcc/v1' );

require_once PFCC_PATH . 'includes/class-pfcc-database.php';
require_once PFCC_PATH . 'includes/class-pfcc-activation.php';
require_once PFCC_PATH . 'includes/class-pfcc-membership.php';
require_once PFCC_PATH . 'includes/class-pfcc-contacts.php';
require_once PFCC_PATH . 'includes/class-pfcc-contacts-rest.php';
require_once PFCC_PATH . 'includes/class-pfcc-devices-rest.php';
require_once PFCC_PATH . 'includes/class-pfcc-device-auth.php';
require_once PFCC_PATH . 'includes/class-pfcc-applications.php';
require_once PFCC_PATH . 'includes/class-pfcc-applications-rest.php';
require_once PFCC_PATH . 'includes/class-pfcc-applications-admin.php';
require_once PFCC_PATH . 'includes/class-pfcc-rest.php';
require_once PFCC_PATH . 'includes/class-pfcc-plugin.php';

/**
 * Bootstrap the plugin after all plugins have loaded.
 *
 * @return void
 */
function pfcc_encrypted_chat_boot() {
	PFCC_Database::maybe_upgrade();
	$plugin = new PFCC_Plugin();
	$plugin->register_hooks();
}
add_action( 'plugins_loaded', 'pfcc_encrypted_chat_boot' );

/**
 * Install or upgrade the plugin's own schema.
 *
 * @return void
 */
function pfcc_encrypted_chat_activate() {
	PFCC_Database::install();
	PFCC_Activation::ensure_vip_chat_page();
}
register_activation_hook( __FILE__, 'pfcc_encrypted_chat_activate' );

/**
 * Clear scheduled plugin maintenance when the plugin is deactivated.
 *
 * @return void
 */
function pfcc_encrypted_chat_deactivate() {
	wp_clear_scheduled_hook( 'pfcc_cleanup_device_nonces' );
}
register_deactivation_hook( __FILE__, 'pfcc_encrypted_chat_deactivate' );

