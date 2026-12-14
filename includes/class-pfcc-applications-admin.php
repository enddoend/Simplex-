<?php
/**
 * Administrator view for Creator applications.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Displays pending applications without granting Creator status.
 */
final class PFCC_Applications_Admin {

	/** @var PFCC_Applications */
	private $applications;

	/**
	 * @param PFCC_Applications $applications Application service.
	 */
	public function __construct( $applications ) {
		$this->applications = $applications;
	}

	/**
	 * Register submenu.
	 *
	 * @return void
	 */
	public function register_menu() {
		add_submenu_page(
			'pf-cc-encrypted-chat',
			__( 'Creator applications', 'pf-cc-encrypted-chat' ),
			__( 'Creator applications', 'pf-cc-encrypted-chat' ),
			'manage_options',
			'pfcc-applications',
			array( $this, 'render' )
		);
	}

	/**
	 * Render pending application queue.
	 *
	 * @return void
	 */
	public function render() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to view this page.', 'pf-cc-encrypted-chat' ) );
		}

		$rows = $this->applications->list_pending( 100 );
		?>
		<div class="wrap">
			<h1><?php echo esc_html__( 'Creator applications', 'pf-cc-encrypted-chat' ); ?></h1>
			<p><?php echo esc_html__( 'Review applicant details. This queue does not activate Creator accounts; membership-level approval will be added after the installed RCP API is verified.', 'pf-cc-encrypted-chat' ); ?></p>
			<table class="widefat striped">
				<thead>
					<tr>
						<th><?php echo esc_html__( 'Applicant', 'pf-cc-encrypted-chat' ); ?></th>
						<th><?php echo esc_html__( 'Proposed Creator name', 'pf-cc-encrypted-chat' ); ?></th>
						<th><?php echo esc_html__( 'Description', 'pf-cc-encrypted-chat' ); ?></th>
						<th><?php echo esc_html__( 'Submitted (UTC)', 'pf-cc-encrypted-chat' ); ?></th>
					</tr>
				</thead>
				<tbody>
					<?php if ( empty( $rows ) ) : ?>
						<tr><td colspan="4"><?php echo esc_html__( 'No pending applications.', 'pf-cc-encrypted-chat' ); ?></td></tr>
					<?php else : ?>
						<?php foreach ( $rows as $row ) : ?>
							<tr>
								<td>
									<strong><?php echo esc_html( $row['user_email'] ? $row['user_email'] : __( 'Unknown account', 'pf-cc-encrypted-chat' ) ); ?></strong>
									<br><code><?php echo esc_html( (string) $row['user_id'] ); ?></code>
								</td>
								<td><?php echo esc_html( $row['proposed_name'] ); ?></td>
								<td><?php echo esc_html( $row['description'] ); ?></td>
								<td><?php echo esc_html( $row['created_at'] ); ?></td>
							</tr>
						<?php endforeach; ?>
					<?php endif; ?>
				</tbody>
			</table>
		</div>
		<?php
	}
}
