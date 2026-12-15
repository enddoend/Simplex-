<?php
/**
 * Main plugin coordinator.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Coordinates the standalone pF CC Encrypted Chat plugin.
 */
final class PFCC_Plugin {

	/**
	 * Register WordPress hooks.
	 *
	 * @return void
	 */
	public function register_hooks() {
		add_shortcode( 'pf_cc_encrypted_chat', array( $this, 'render_chat_shell' ) );
		add_action( 'admin_menu', array( $this, 'register_admin_menu' ) );
	}

	/**
	 * Render the application mount point.
	 *
	 * The chat engine is intentionally not simulated here. The browser client
	 * will be mounted only after a verified SimpleX-compatible engine is selected.
	 *
	 * @return string
	 */
	public function render_chat_shell() {
		if ( ! is_user_logged_in() ) {
			return '<p>' . esc_html__( 'Please log in to access encrypted chat.', 'pf-cc-encrypted-chat' ) . '</p>';
		}

		return '<section class="pfcc-app" data-pfcc-app="chat" aria-live="polite">'
			. '<p>' . esc_html__( 'Encrypted chat is being initialized.', 'pf-cc-encrypted-chat' ) . '</p>'
			. '</section>';
	}

	/**
	 * Register a minimal administration page.
	 *
	 * @return void
	 */
	public function register_admin_menu() {
		add_menu_page(
			__( 'pF CC Encrypted Chat', 'pf-cc-encrypted-chat' ),
			__( 'pF CC Encrypted Chat', 'pf-cc-encrypted-chat' ),
			'manage_options',
			'pf-cc-encrypted-chat',
			array( $this, 'render_admin_page' ),
			'dashicons-lock'
		);
	}

	/**
	 * Render the plugin status page.
	 *
	 * @return void
	 */
	public function render_admin_page() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		?>
		<div class="wrap">
			<h1><?php echo esc_html__( 'pF CC Encrypted Chat', 'pf-cc-encrypted-chat' ); ?></h1>
			<p><?php echo esc_html__( 'The standalone plugin foundation is installed. SimpleX engine integration and membership configuration are not yet enabled.', 'pf-cc-encrypted-chat' ); ?></p>
		</div>
		<?php
	}
}
