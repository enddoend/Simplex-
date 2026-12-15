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
		add_shortcode( 'vip_chat', array( $this, 'render_chat_shell' ) );
		add_shortcode( 'pf_cc_encrypted_chat', array( $this, 'render_chat_shell' ) );
		add_action( 'admin_menu', array( $this, 'register_admin_menu' ) );
		add_action( 'wp_enqueue_scripts', array( $this, 'register_frontend_assets' ) );
		add_action( 'rest_api_init', array( $this, 'register_rest_routes' ) );
	}

	/**
	 * Create the VIP CHAT page on activation without overwriting an existing page.
	 *
	 * @return void
	 */
	public static function activate() {
		$page = get_page_by_path( 'vip-chat', OBJECT, 'page' );
		if ( $page instanceof WP_Post ) {
			update_option( 'pfcc_vip_chat_page_id', (int) $page->ID );
			return;
		}

		$page_id = wp_insert_post(
			array(
				'post_type'    => 'page',
				'post_status'  => 'publish',
				'post_title'   => 'VIP CHAT',
				'post_name'    => 'vip-chat',
				'post_content' => '[vip_chat]',
			),
			true
		);

		if ( ! is_wp_error( $page_id ) ) {
			update_option( 'pfcc_vip_chat_page_id', (int) $page_id );
		}
	}

	/**
	 * Register frontend styles and scripts.
	 *
	 * @return void
	 */
	public function register_frontend_assets() {
		if ( ! is_singular() ) {
			return;
		}

		global $post;
		if ( ! $post instanceof WP_Post || ! has_shortcode( $post->post_content, 'vip_chat' ) && ! has_shortcode( $post->post_content, 'pf_cc_encrypted_chat' ) ) {
			return;
		}

		wp_enqueue_style(
			'pfcc-chat',
			PFCC_URL . 'assets/css/chat.css',
			array(),
			PFCC_VERSION
		);
		wp_enqueue_script(
			'pfcc-chat',
			PFCC_URL . 'assets/js/app.js',
			array(),
			PFCC_VERSION,
			true
		);
		wp_localize_script(
			'pfcc-chat',
			'PFCCConfig',
			array(
				'restRoot' => esc_url_raw( rest_url( 'pfcc/v1/' ) ),
				'nonce'    => wp_create_nonce( 'wp_rest' ),
			)
		);
	}

	/**
	 * Register authenticated, read-only foundation endpoints.
	 *
	 * @return void
	 */
	public function register_rest_routes() {
		$permission = static function () {
			return is_user_logged_in();
		};

		register_rest_route(
			'pfcc/v1',
			'/me',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => $permission,
				'callback'            => array( $this, 'rest_me' ),
			)
		);
		register_rest_route(
			'pfcc/v1',
			'/status',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => $permission,
				'callback'            => array( $this, 'rest_status' ),
			)
		);
		register_rest_route(
			'pfcc/v1',
			'/creators',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => $permission,
				'callback'            => array( $this, 'rest_creators' ),
			)
		);
	}

	/**
	 * Return the minimum account profile required by the browser dashboard.
	 *
	 * @return WP_REST_Response
	 */
	public function rest_me() {
		$user = wp_get_current_user();
		return rest_ensure_response(
			array(
				'display_name' => $user->display_name,
				'roles'        => array(
					'creator' => in_array( 'pfcc_creator', (array) $user->roles, true ),
				),
			)
		);
	}

	/**
	 * Report honestly which integrations are not yet enabled.
	 *
	 * @return WP_REST_Response
	 */
	public function rest_status() {
		return rest_ensure_response(
			array(
				'simplex_engine'         => 'not_connected',
				'membership_integration' => 'not_configured',
				'messaging_enabled'      => false,
			)
		);
	}

	/**
	 * Return an empty, typed directory until Creator publishing is implemented.
	 *
	 * @return WP_REST_Response
	 */
	public function rest_creators() {
		return rest_ensure_response( array( 'items' => array() ) );
	}

	/**
	 * Render the application mount point.
	 *
	 * @return string
	 */
	public function render_chat_shell() {
		if ( ! is_user_logged_in() ) {
			return '<div class="pfcc-shell"><p class="pfcc-notice">' . esc_html__( 'Logga in för att komma åt VIP CHAT.', 'pf-cc-encrypted-chat' ) . '</p></div>';
		}

		return '<main class="pfcc-shell" data-pfcc-app="chat" aria-live="polite">'
			. '<p class="pfcc-loading">' . esc_html__( 'Laddar VIP CHAT…', 'pf-cc-encrypted-chat' ) . '</p>'
			. '</main>';
	}

	/**
	 * Register a minimal administration page.
	 *
	 * @return void
	 */
	public function register_admin_menu() {
		add_menu_page(
			__( 'VIP CHAT', 'pf-cc-encrypted-chat' ),
			__( 'VIP CHAT', 'pf-cc-encrypted-chat' ),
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
		$page_id = (int) get_option( 'pfcc_vip_chat_page_id' );
		$page_url = $page_id ? get_permalink( $page_id ) : '';
		?>
		<div class="wrap">
			<h1><?php echo esc_html__( 'VIP CHAT', 'pf-cc-encrypted-chat' ); ?></h1>
			<p><?php echo esc_html__( 'WordPress-grunden är installerad. SimpleX-motorn och medlemskontrollen är ännu inte aktiverade.', 'pf-cc-encrypted-chat' ); ?></p>
			<?php if ( $page_url ) : ?>
				<p><a class="button button-primary" href="<?php echo esc_url( $page_url ); ?>"><?php echo esc_html__( 'Öppna VIP CHAT', 'pf-cc-encrypted-chat' ); ?></a></p>
			<?php endif; ?>
			<p><?php echo esc_html__( 'Shortcode: [vip_chat] (äldre alias: [pf_cc_encrypted_chat])', 'pf-cc-encrypted-chat' ); ?></p>
		</div>
		<?php
	}
}
