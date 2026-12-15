<?php
/**
 * Plugin Name: pF CC Encrypted Chat
 * Description: Browser-based, end-to-end encrypted one-to-one chat integration for WordPress.
 * Version: 0.1.0
 * Requires at least: 6.5
 * Requires PHP: 8.1
 * Text Domain: pf-cc-encrypted-chat
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'PFCC_VERSION', '0.1.0' );
define( 'PFCC_FILE', __FILE__ );
define( 'PFCC_PATH', plugin_dir_path( __FILE__ ) );
define( 'PFCC_URL', plugin_dir_url( __FILE__ ) );

require_once PFCC_PATH . 'includes/class-pfcc-plugin.php';

/**
 * Start the plugin after WordPress has loaded.
 *
 * @return void
 */
function pfcc_encrypted_chat_boot() {
	$plugin = new PFCC_Plugin();
	$plugin->register_hooks();
}
add_action( 'plugins_loaded', 'pfcc_encrypted_chat_boot' );
