<?php
/**
 * Activation-time WordPress page setup.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Creates the public VIP CHAT landing page without duplicating it on reactivation.
 */
final class PFCC_Activation {

	const PAGE_OPTION  = 'pfcc_chat_page_id';
	const PAGE_SETUP_VERSION_OPTION = 'pfcc_chat_page_setup_version';
	const PAGE_SETUP_VERSION = '2';
	const SHORTCODE = 'pf_cc_chat';
	const NOTICE_OPTION = 'pfcc_activation_page_notice';

	/**
	 * Ensure a published VIP CHAT page exists with the current dashboard shortcode.
	 *
	 * @return void
	 */
	public static function ensure_chat_page() {
		$saved_id = absint( get_option( self::PAGE_OPTION, 0 ) );
		if ( $saved_id ) {
			$saved_page = get_post( $saved_id );
			if ( $saved_page && 'page' === $saved_page->post_type && 'trash' !== $saved_page->post_status ) {
				$needs_update = (
					'VIP CHAT' !== $saved_page->post_title ||
					! has_shortcode( $saved_page->post_content, self::SHORTCODE ) ||
					'publish' !== $saved_page->post_status ||
					'vip-chat' !== $saved_page->post_name
				);
				if ( $needs_update ) {
					$content = $saved_page->post_content;
					if ( ! has_shortcode( $content, self::SHORTCODE ) ) {
						$content = trim( $content . "\n\n[pf_cc_chat]" );
					}
					$updated = wp_update_post(
						array(
							'ID'           => $saved_id,
							'post_title'   => 'VIP CHAT',
							'post_content' => $content,
							'post_status'  => 'publish',
							'post_name'    => 'vip-chat',
						),
						true
					);
					if ( is_wp_error( $updated ) ) {
						self::store_notice( $updated->get_error_message() );
						return;
					}
				}
				delete_option( self::NOTICE_OPTION );
				return;
			}
		}

		$existing = get_page_by_path( 'vip-chat', OBJECT, 'page' );
		if ( $existing && has_shortcode( $existing->post_content, self::SHORTCODE ) ) {
			if ( 'publish' !== $existing->post_status || 'VIP CHAT' !== $existing->post_title ) {
				$updated = wp_update_post(
					array(
						'ID'          => $existing->ID,
						'post_title'  => 'VIP CHAT',
						'post_name'   => 'vip-chat',
						'post_status' => 'publish',
					),
					true
				);
				if ( is_wp_error( $updated ) ) {
					self::store_notice( $updated->get_error_message() );
					return;
				}
			}
			update_option( self::PAGE_OPTION, (int) $existing->ID, false );
			delete_option( self::NOTICE_OPTION );
			return;
		}

		$page_id = wp_insert_post(
			array(
				'post_type'    => 'page',
				'post_status'  => 'publish',
				'post_title'   => 'VIP CHAT',
				'post_name'    => 'vip-chat',
				'post_content' => '[pf_cc_chat]',
			),
			true
		);

		if ( is_wp_error( $page_id ) || ! $page_id ) {
			$message = is_wp_error( $page_id ) ? $page_id->get_error_message() : __( 'WordPress could not create the VIP CHAT page.', 'pf-cc-encrypted-chat' );
			self::store_notice( $message );
			return;
		}

		update_option( self::PAGE_OPTION, (int) $page_id, false );
		delete_option( self::NOTICE_OPTION );
	}

	/**
	 * Repair the generated page once after plugin upgrades, without requiring reactivation.
	 * Failed attempts are retried on the next admin request because the version marker
	 * is written only after the page setup succeeds.
	 *
	 * @return void
	 */
	public static function maybe_upgrade_chat_page() {
		if ( self::PAGE_SETUP_VERSION === get_option( self::PAGE_SETUP_VERSION_OPTION, '' ) ) {
			return;
		}

		self::ensure_chat_page();
		if ( ! get_option( self::NOTICE_OPTION, '' ) ) {
			update_option( self::PAGE_SETUP_VERSION_OPTION, self::PAGE_SETUP_VERSION, false );
		}
	}

	/**
	 * Store an administrator-visible setup error without failing plugin activation.
	 *
	 * @param string $message Setup error.
	 * @return void
	 */
	private static function store_notice( $message ) {
		update_option( self::NOTICE_OPTION, sanitize_text_field( $message ), false );
	}

	/**
	 * Show a one-time notice if WordPress could not create the page.
	 *
	 * @return void
	 */
	public static function render_activation_notice() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		$message = get_option( self::NOTICE_OPTION, '' );
		if ( ! $message ) {
			return;
		}
		?>
		<div class="notice notice-error">
			<p><?php echo esc_html( $message ); ?></p>
			<p><?php echo esc_html__( 'Create a WordPress page titled VIP CHAT and add the shortcode [pf_cc_chat].', 'pf-cc-encrypted-chat' ); ?></p>
		</div>
		<?php
		delete_option( self::NOTICE_OPTION );
	}
}
