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
		add_action( 'admin_notices', array( 'PFCC_Activation', 'render_activation_notice' ) );
		add_action( 'admin_init', array( 'PFCC_Activation', 'maybe_upgrade_chat_page' ) );
		add_action( 'pfcc_cleanup_device_nonces', array( 'PFCC_Device_Auth', 'cleanup_expired_nonces' ) );
		if ( ! wp_next_scheduled( 'pfcc_cleanup_device_nonces' ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', 'pfcc_cleanup_device_nonces' );
		}
		add_action( 'rest_api_init', array( new PFCC_REST(), 'register_routes' ) );
		$contacts = new PFCC_Contacts( $GLOBALS['wpdb'], new PFCC_Membership() );
		$device_auth = new PFCC_Device_Auth( $GLOBALS['wpdb'] );
		$contacts_rest = new PFCC_Contacts_REST( $contacts, $device_auth );
		$devices_rest = new PFCC_Devices_REST( $GLOBALS['wpdb'] );
		add_action( 'rest_api_init', array( $devices_rest, 'register_routes' ) );
		add_action( 'rest_api_init', array( $contacts_rest, 'register_routes' ) );
		$applications = new PFCC_Applications( $GLOBALS['wpdb'] );
		$applications_rest = new PFCC_Applications_REST( $applications, $device_auth );
		add_action( 'rest_api_init', array( $applications_rest, 'register_routes' ) );
		$applications_admin = new PFCC_Applications_Admin( $applications );
		add_action( 'admin_menu', array( $applications_admin, 'register_menu' ) );
		add_shortcode( 'pf_cc_creator_application', array( $this, 'render_application_form' ) );
		add_action( 'wp_enqueue_scripts', array( $this, 'register_assets' ) );
		add_shortcode( 'pf_cc_encrypted_chat', array( $this, 'render_chat_shell' ) );
		add_shortcode( 'pf_cc_chat', array( $this, 'render_chat_shell' ) );
		add_shortcode( 'pf_cc_creators', array( $this, 'render_directory' ) );
		add_action( 'admin_menu', array( $this, 'register_admin_menu' ) );
	}

	/**
	 * Register front-end assets.
	 *
	 * @return void
	 */
	public function register_assets() {
		wp_register_style(
			'pfcc-app',
			PFCC_URL . 'assets/css/app.css',
			array(),
			PFCC_VERSION
		);
		wp_register_script(
			'pfcc-vault-crypto',
			PFCC_URL . 'assets/js/storage/vault-crypto.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-vault-store',
			PFCC_URL . 'assets/js/storage/vault-store.js',
			array( 'pfcc-vault-crypto' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-web-lock-provider',
			PFCC_URL . 'assets/js/storage/smp-web-lock-provider.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-worker-message-port',
			PFCC_URL . 'assets/js/storage/smp-worker-message-port.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-simplex-worker-client',
			PFCC_URL . 'assets/js/storage/smp-simplex-worker-client.js',
			array( 'pfcc-smp-worker-message-port' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-simplex-worker-client-factory',
			PFCC_URL . 'assets/js/storage/smp-simplex-worker-client-factory.js',
			array( 'pfcc-smp-simplex-worker-client', 'pfcc-smp-worker-message-port' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-agent-vault-bridge',
			PFCC_URL . 'assets/js/storage/smp-agent-vault-bridge.js',
			array( 'pfcc-vault-store', 'pfcc-smp-web-lock-provider' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-protocol-repository',
			PFCC_URL . 'assets/js/protocol/protocol-repository.js',
			array( 'pfcc-vault-store' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-ratchet-lock',
			PFCC_URL . 'assets/js/protocol/ratchet-lock.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-vault-lifecycle',
			PFCC_URL . 'assets/js/security/vault-lifecycle.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-browser-capabilities',
			PFCC_URL . 'assets/js/security/browser-capabilities.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-queue-security-state',
			PFCC_URL . 'assets/js/protocol/smp-queue-security-state.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-queue-send-gate',
			PFCC_URL . 'assets/js/protocol/smp-queue-send-gate.js',
			array( 'pfcc-protocol-repository', 'pfcc-ratchet-lock' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-browser-security-context',
			PFCC_URL . 'assets/js/protocol/smp-browser-security-context.js',
			array( 'pfcc-protocol-repository', 'pfcc-ratchet-lock', 'pfcc-smp-queue-security-state', 'pfcc-smp-queue-send-gate' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-queue-lifecycle',
			PFCC_URL . 'assets/js/protocol/smp-queue-lifecycle.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-keepalive',
			PFCC_URL . 'assets/js/protocol/smp-keepalive.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-inbound-delivery-ledger',
			PFCC_URL . 'assets/js/protocol/smp-inbound-delivery-ledger.js',
			array( 'pfcc-protocol-repository', 'pfcc-ratchet-lock' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-router-response-parser',
			PFCC_URL . 'assets/js/protocol/smp-router-response-parser.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-delivery-receipt-processor',
			PFCC_URL . 'assets/js/protocol/smp-delivery-receipt-processor.js',
			array( 'pfcc-protocol-repository', 'pfcc-smp-outbox-state' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-inbound-message-processor',
			PFCC_URL . 'assets/js/protocol/smp-inbound-message-processor.js',
			array( 'pfcc-protocol-repository', 'pfcc-ratchet-lock', 'pfcc-smp-agent-message-codec', 'pfcc-smp-agent-message-chain', 'pfcc-smp-eready-validator', 'pfcc-smp-delivery-receipt-processor' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-inbound-notification-handler',
			PFCC_URL . 'assets/js/protocol/smp-inbound-notification-handler.js',
			array( 'pfcc-smp-inbound-delivery-ledger', 'pfcc-smp-router-response-parser' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-agent-adapter-registry',
			PFCC_URL . 'assets/js/protocol/smp-agent-adapter-registry.js',
			array( 'pfcc-smp-agent-adapter-contract' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-agent-adapter-contract',
			PFCC_URL . 'assets/js/protocol/smp-agent-adapter-contract.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-agent-envelope',
			PFCC_URL . 'assets/js/protocol/smp-agent-envelope.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-agent-message-codec',
			PFCC_URL . 'assets/js/protocol/smp-agent-message-codec.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-pqdr-header-codec',
			PFCC_URL . 'assets/js/protocol/smp-pqdr-header-codec.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-e2e-crypto-provider',
			PFCC_URL . 'assets/js/protocol/smp-e2e-crypto-provider.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-pqdr-kem-state',
			PFCC_URL . 'assets/js/protocol/smp-pqdr-kem-state.js',
			array( 'pfcc-smp-pqdr-header-codec' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-ratchet-sync-state',
			PFCC_URL . 'assets/js/protocol/smp-ratchet-sync-state.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-eready-validator',
			PFCC_URL . 'assets/js/protocol/smp-eready-validator.js',
			array( 'pfcc-smp-agent-message-codec' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-eready-sync-coordinator',
			PFCC_URL . 'assets/js/protocol/smp-eready-sync-coordinator.js',
			array( 'pfcc-protocol-repository', 'pfcc-ratchet-lock', 'pfcc-smp-eready-validator' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-agent-message-chain',
			PFCC_URL . 'assets/js/protocol/smp-agent-message-chain.js',
			array( 'pfcc-smp-agent-message-codec' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-router-pin-store',
			PFCC_URL . 'assets/js/protocol/smp-router-pin-store.js',
			array( 'pfcc-protocol-repository' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-handshake-coordinator',
			PFCC_URL . 'assets/js/protocol/smp-handshake-coordinator.js',
			array( 'pfcc-smp-session-supervisor', 'pfcc-smp-router-trust-gate' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-router-trust-gate',
			PFCC_URL . 'assets/js/protocol/smp-router-trust-gate.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-authenticated-command-gate',
			PFCC_URL . 'assets/js/protocol/smp-authenticated-command-gate.js',
			array( 'pfcc-smp-session-supervisor', 'pfcc-smp-wire-pipeline' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-session-supervisor',
			PFCC_URL . 'assets/js/protocol/smp-session-supervisor.js',
			array( 'pfcc-smp-router-trust-gate' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-outbound-message-processor',
			PFCC_URL . 'assets/js/protocol/smp-outbound-message-processor.js',
			array( 'pfcc-protocol-repository', 'pfcc-ratchet-lock', 'pfcc-smp-outbox-state', 'pfcc-smp-command-builder', 'pfcc-smp-connection-runtime', 'pfcc-smp-router-response-parser', 'pfcc-smp-ratchet-sync-state' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-outbox-state',
			PFCC_URL . 'assets/js/protocol/smp-outbox-state.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-block-codec',
			PFCC_URL . 'assets/js/protocol/smp-block-codec.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-transmission-codec',
			PFCC_URL . 'assets/js/protocol/smp-transmission-codec.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-correlation-manager',
			PFCC_URL . 'assets/js/protocol/smp-correlation-manager.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-response-dispatcher',
			PFCC_URL . 'assets/js/protocol/smp-response-dispatcher.js',
			array( 'pfcc-smp-correlation-manager' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-wss-transport',
			PFCC_URL . 'assets/js/protocol/smp-wss-transport.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-command-builder',
			PFCC_URL . 'assets/js/protocol/smp-command-builder.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-queue-contact-binding',
			PFCC_URL . 'assets/js/protocol/smp-queue-contact-binding.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-queue-controller',
			PFCC_URL . 'assets/js/protocol/smp-queue-controller.js',
			array( 'pfcc-smp-queue-contact-binding', 'pfcc-smp-queue-lifecycle', 'pfcc-smp-router-response-parser', 'pfcc-smp-command-builder', 'pfcc-smp-connection-runtime' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-connection-runtime',
			PFCC_URL . 'assets/js/protocol/smp-connection-runtime.js',
			array( 'pfcc-smp-wss-transport', 'pfcc-smp-wire-pipeline', 'pfcc-smp-handshake-coordinator', 'pfcc-smp-block-codec', 'pfcc-smp-transmission-codec', 'pfcc-smp-correlation-manager', 'pfcc-smp-response-dispatcher' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-wire-pipeline',
			PFCC_URL . 'assets/js/protocol/smp-wire-pipeline.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-reconnect-policy',
			PFCC_URL . 'assets/js/protocol/smp-reconnect-policy.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-device-client',
			PFCC_URL . 'assets/js/security/device-client.js',
			array( 'pfcc-vault-store' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-encrypted-thread-store',
			PFCC_URL . 'assets/js/storage/encrypted-thread-store.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-thread-view',
			PFCC_URL . 'assets/js/ui/thread-view.js',
			array( 'pfcc-encrypted-thread-store' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-contact-access',
			PFCC_URL . 'assets/js/protocol/smp-contact-access.js',
			array( 'pfcc-protocol-repository', 'pfcc-ratchet-lock', 'pfcc-device-client' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-session-access-composition',
			PFCC_URL . 'assets/js/protocol/smp-session-access-composition.js',
			array( 'pfcc-smp-contact-access', 'pfcc-smp-queue-contact-binding' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-smp-agent-session',
			PFCC_URL . 'assets/js/protocol/smp-agent-session.js',
			array( 'pfcc-smp-agent-adapter-registry', 'pfcc-smp-agent-adapter-contract', 'pfcc-smp-agent-vault-bridge', 'pfcc-smp-contact-access' ),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-chat-access-guard',
			PFCC_URL . 'assets/js/security/chat-access-guard.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_register_script(
			'pfcc-app',
			PFCC_URL . 'assets/js/app.js',
			array( 'pfcc-smp-agent-session', 'pfcc-smp-session-access-composition', 'pfcc-smp-contact-access', 'pfcc-smp-queue-contact-binding', 'pfcc-chat-access-guard', 'pfcc-thread-view', 'pfcc-encrypted-thread-store', 'pfcc-vault-store', 'pfcc-smp-web-lock-provider', 'pfcc-smp-agent-vault-bridge', 'pfcc-device-client', 'pfcc-protocol-repository', 'pfcc-ratchet-lock', 'pfcc-browser-capabilities', 'pfcc-vault-lifecycle', 'pfcc-smp-queue-lifecycle', 'pfcc-smp-queue-security-state', 'pfcc-smp-queue-send-gate', 'pfcc-smp-browser-security-context', 'pfcc-smp-keepalive', 'pfcc-smp-wire-pipeline', 'pfcc-smp-reconnect-policy', 'pfcc-smp-session-supervisor', 'pfcc-smp-outbox-state', 'pfcc-smp-router-trust-gate', 'pfcc-smp-authenticated-command-gate', 'pfcc-smp-router-pin-store', 'pfcc-smp-handshake-coordinator', 'pfcc-smp-inbound-delivery-ledger', 'pfcc-smp-router-response-parser', 'pfcc-smp-inbound-notification-handler', 'pfcc-smp-inbound-message-processor', 'pfcc-smp-delivery-receipt-processor', 'pfcc-smp-agent-adapter-contract', 'pfcc-smp-agent-adapter-registry', 'pfcc-smp-agent-envelope', 'pfcc-smp-agent-message-codec', 'pfcc-smp-agent-message-chain', 'pfcc-smp-pqdr-header-codec', 'pfcc-smp-e2e-crypto-provider', 'pfcc-smp-pqdr-kem-state', 'pfcc-smp-ratchet-sync-state', 'pfcc-smp-eready-validator', 'pfcc-smp-eready-sync-coordinator', 'pfcc-smp-connection-runtime', 'pfcc-smp-command-builder', 'pfcc-smp-queue-controller', 'pfcc-smp-outbound-message-processor', 'pfcc-smp-simplex-worker-client-factory' ),
			PFCC_VERSION,
			true
		);
		wp_localize_script(
			'pfcc-app',
			'PFCCConfig',
			array(
				'restRoot' => esc_url_raw( rest_url( PFCC_REST_NAMESPACE . '/' ) ),
				'nonce'    => wp_create_nonce( 'wp_rest' ),
				'loggedIn' => is_user_logged_in(),
				'userId'   => get_current_user_id(),
			)
		);
	}

	/**
	 * Render the app mount point.
	 *
	 * @return string
	 */
	public function render_chat_shell() {
		if ( ! is_user_logged_in() ) {
			return '<p>' . esc_html__( 'Please log in to access your chat dashboard.', 'pf-cc-encrypted-chat' ) . '</p>';
		}

		wp_enqueue_style( 'pfcc-app' );
		wp_enqueue_script( 'pfcc-app' );

		return '<main class="pfcc-app pfcc-chat-compact" data-pfcc-app="dashboard" aria-live="polite">'
			. '<p class="pfcc-loading">' . esc_html__( 'Loading encrypted chat workspace…', 'pf-cc-encrypted-chat' ) . '</p>'
			. '</main>';
	}

	/**
	 * Render the public Creator directory.
	 *
	 * @return string
	 */
	public function render_directory() {
		wp_enqueue_style( 'pfcc-app' );
		wp_enqueue_script( 'pfcc-app' );

		return '<section class="pfcc-app pfcc-directory" data-pfcc-app="directory" aria-live="polite">'
			. '<p class="pfcc-loading">' . esc_html__( 'Loading Creators…', 'pf-cc-encrypted-chat' ) . '</p>'
			. '</section>';
	}

	/**
	 * Render the Creator application form.
	 *
	 * @return string
	 */
	public function render_application_form() {
		if ( ! is_user_logged_in() ) {
			return '<p>' . esc_html__( 'Please log in to apply as a Creator.', 'pf-cc-encrypted-chat' ) . '</p>';
		}
		wp_enqueue_style( 'pfcc-app' );
		wp_enqueue_script( 'pfcc-app' );
		return '<section class="pfcc-app" data-pfcc-application-form="1">'
			. '<h2>' . esc_html__( 'Apply to become a Creator', 'pf-cc-encrypted-chat' ) . '</h2>'
			. '<form class="pfcc-application-form">'
			. '<label>' . esc_html__( 'Public Creator name', 'pf-cc-encrypted-chat' ) . '<input name="proposed_name" type="text" minlength="2" maxlength="80" required></label>'
			. '<label>' . esc_html__( 'Description', 'pf-cc-encrypted-chat' ) . '<textarea name="description" maxlength="1000" rows="5"></textarea></label>'
			. '<button type="submit">' . esc_html__( 'Submit application', 'pf-cc-encrypted-chat' ) . '</button>'
			. '<p class="pfcc-application-status" role="status" aria-live="polite"></p>'
			. '</form></section>';
	}

	/**
	 * Register the plugin administration page.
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
	 * Render a truthful implementation status page.
	 *
	 * @return void
	 */
	public function render_admin_page() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		?>
		<div class="wrap pfcc-admin">
			<h1><?php echo esc_html__( 'pF CC Encrypted Chat', 'pf-cc-encrypted-chat' ); ?></h1>
			<p><?php echo esc_html__( 'The standalone WordPress foundation is active.', 'pf-cc-encrypted-chat' ); ?></p>
			<?php
			$chat_page_id = absint( get_option( PFCC_Activation::PAGE_OPTION, 0 ) );
			$chat_page_url = $chat_page_id ? get_permalink( $chat_page_id ) : '';
			if ( $chat_page_url ) :
				?>
				<p><strong><?php echo esc_html__( 'VIP CHAT page:', 'pf-cc-encrypted-chat' ); ?></strong> <a href="<?php echo esc_url( $chat_page_url ); ?>" target="_blank" rel="noopener noreferrer"><?php echo esc_html( get_the_title( $chat_page_id ) ); ?></a></p>
			<?php endif; ?>
			<table class="widefat striped" style="max-width:760px">
				<tbody>
					<tr><th><?php echo esc_html__( 'Account and Creator directory', 'pf-cc-encrypted-chat' ); ?></th><td><?php echo esc_html__( 'Foundation available', 'pf-cc-encrypted-chat' ); ?></td></tr>
					<tr><th><?php echo esc_html__( 'Restrict Content Pro', 'pf-cc-encrypted-chat' ); ?></th><td><?php echo function_exists( 'rcp_get_customer_by_user_id' ) && function_exists( 'rcp_get_membership_level' ) ? esc_html__( 'RCP API detected — compatibility and live membership checks still require site testing', 'pf-cc-encrypted-chat' ) : esc_html__( 'RCP API not detected — membership access remains blocked', 'pf-cc-encrypted-chat' ); ?></td></tr>
					<tr><th><?php echo esc_html__( 'SimpleX browser engine', 'pf-cc-encrypted-chat' ); ?></th><td><?php echo esc_html__( 'Not selected or integrated', 'pf-cc-encrypted-chat' ); ?></td></tr>
					<tr><th><?php echo esc_html__( 'End-to-end messaging', 'pf-cc-encrypted-chat' ); ?></th><td><?php echo esc_html__( 'Not available yet', 'pf-cc-encrypted-chat' ); ?></td></tr>
				</tbody>
			</table>
			<p><?php echo esc_html__( 'WordPress does not store message plaintext, private identity keys, or invitation secrets.', 'pf-cc-encrypted-chat' ); ?></p>
		</div>
		<?php
	}
}

