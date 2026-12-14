<?php
/**
 * Uninstall handler.
 *
 * Plugin data is retained by default so deactivation or accidental uninstall
 * does not destroy Creator relationships or device registration metadata.
 * A separately designed, explicit data-erasure workflow may be added later.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

// Intentionally retain PFCC tables and options.
