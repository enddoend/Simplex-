<?php
/**
 * Administrator review workflow for Creator applications.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Lists and reviews Creator applications.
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
	 * Register admin menu and review handler.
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
		add_action( 'admin_post_pfcc_review_application', array( $this, 'handle_review' ) );
	}

	/**
	 * Process a review action from a privileged administrator.
	 *
	 * @return void
	 */
	public function handle_review() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to review applications.', 'pf-cc-encrypted-chat' ), 403 );
		}

		$application_id = isset( $_POST['application_id'] ) ? absint( wp_unslash( $_POST['application_id'] ) ) : 0;
		check_admin_referer( 'pfcc_review_application_' . $application_id );

		$decision = isset( $_POST['decision'] ) ? sanitize_key( wp_unslash( $_POST['decision'] ) ) : '';
		$level_id = isset( $_POST['membership_level_id'] ) ? absint( wp_unslash( $_POST['membership_level_id'] ) ) : 0;
		$result   = $this->applications->review( $application_id, $decision, $level_id, get_current_user_id() );

		$redirect = add_query_arg(
			array(
				'page'          => 'pfcc-applications',
				'pfcc_reviewed' => is_wp_error( $result ) ? '0' : '1',
				'pfcc_message'  => is_wp_error( $result ) ? $result->get_error_code() : $decision,
			),
			admin_url( 'admin.php' )
		);
		wp_safe_redirect( $redirect );
		exit;
	}

	/**
	 * Render pending applications and review controls.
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
			<p><?php echo esc_html__( 'Approval publishes the Creator profile and links it to one exact Restrict Content Pro membership level. Enter the numeric RCP level ID; the plugin verifies that the level exists before making any changes.', 'pf-cc-encrypted-chat' ); ?></p>
			<?php if ( isset( $_GET['pfcc_reviewed'] ) ) : ?>
				<?php $success = '1' === sanitize_text_field( wp_unslash( $_GET['pfcc_reviewed'] ) ); ?>
				<div class="notice <?php echo $success ? 'notice-success' : 'notice-error'; ?> is-dismissible"><p>
					<?php
					if ( $success ) {
						echo esc_html__( 'Application review saved.', 'pf-cc-encrypted-chat' );
					} else {
						echo esc_html__( 'Review failed. Check that RCP is active, the membership level ID is valid, and the application is still pending.', 'pf-cc-encrypted-chat' );
					}
					?>
				</p></div>
			<?php endif; ?>
			<table class="widefat striped">
				<thead>
					<tr>
						<th><?php echo esc_html__( 'Applicant', 'pf-cc-encrypted-chat' ); ?></th>
						<th><?php echo esc_html__( 'Proposed Creator', 'pf-cc-encrypted-chat' ); ?></th>
						<th><?php echo esc_html__( 'Description', 'pf-cc-encrypted-chat' ); ?></th>
						<th><?php echo esc_html__( 'Submitted (UTC)', 'pf-cc-encrypted-chat' ); ?></th>
						<th><?php echo esc_html__( 'Review', 'pf-cc-encrypted-chat' ); ?></th>
					</tr>
				</thead>
				<tbody>
					<?php if ( empty( $rows ) ) : ?>
						<tr><td colspan="5"><?php echo esc_html__( 'No pending applications.', 'pf-cc-encrypted-chat' ); ?></td></tr>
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
								<td>
									<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
										<input type="hidden" name="action" value="pfcc_review_application">
										<input type="hidden" name="application_id" value="<?php echo esc_attr( (string) $row['id'] ); ?>">
										<?php wp_nonce_field( 'pfcc_review_application_' . absint( $row['id'] ) ); ?>
										<label>
											<span class="screen-reader-text"><?php echo esc_html__( 'RCP membership level ID', 'pf-cc-encrypted-chat' ); ?></span>
											<input type="number" name="membership_level_id" min="1" step="1" placeholder="<?php echo esc_attr__( 'RCP level ID', 'pf-cc-encrypted-chat' ); ?>" class="small-text">
										</label>
										<button type="submit" name="decision" value="approve" class="button button-primary"><?php echo esc_html__( 'Approve', 'pf-cc-encrypted-chat' ); ?></button>
										<button type="submit" name="decision" value="reject" class="button"><?php echo esc_html__( 'Reject', 'pf-cc-encrypted-chat' ); ?></button>
									</form>
								</td>
							</tr>
						<?php endforeach; ?>
					<?php endif; ?>
				</tbody>
			</table>
		</div>
		<?php
	}
}
