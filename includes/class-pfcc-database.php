<?php
/**
 * Database schema and versioned installation.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Owns plugin tables. Message bodies, SimpleX keys and invitations are never
 * stored in these WordPress tables.
 */
final class PFCC_Database {

	const SCHEMA_VERSION = '4';

	/**
	 * Run schema installation when the stored version is behind.
	 *
	 * @return void
	 */
	public static function maybe_upgrade() {
		$installed = get_option( 'pfcc_schema_version', '0' );
		if ( version_compare( (string) $installed, self::SCHEMA_VERSION, '<' ) ) {
			self::install();
		}
	}

	/**
	 * Install or upgrade tables.
	 *
	 * @return void
	 */
	public static function install() {
		global $wpdb;

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$charset = $wpdb->get_charset_collate();
		$creators = $wpdb->prefix . 'pfcc_creators';
		$contacts = $wpdb->prefix . 'pfcc_contacts';
		$devices  = $wpdb->prefix . 'pfcc_devices';
		$device_challenges = $wpdb->prefix . 'pfcc_device_challenges';
		$device_nonces = $wpdb->prefix . 'pfcc_device_nonces';
		$audit    = $wpdb->prefix . 'pfcc_audit';
		$applications = $wpdb->prefix . 'pfcc_applications';

		$sql = array();

		$sql[] = "CREATE TABLE {$creators} (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			user_id bigint(20) unsigned NOT NULL,
			membership_level_id bigint(20) unsigned NOT NULL,
			display_name varchar(120) NOT NULL,
			description text NOT NULL,
			status varchar(20) NOT NULL DEFAULT 'pending',
			created_at datetime NOT NULL,
			updated_at datetime NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY user_id (user_id),
			KEY status (status),
			KEY membership_level_id (membership_level_id)
		) ENGINE=InnoDB {$charset};";

		$sql[] = "CREATE TABLE {$contacts} (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			creator_id bigint(20) unsigned NOT NULL,
			subscriber_user_id bigint(20) unsigned NOT NULL,
			status varchar(20) NOT NULL DEFAULT 'requested',
			created_at datetime NOT NULL,
			updated_at datetime NOT NULL,
			approved_at datetime NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY creator_subscriber (creator_id,subscriber_user_id),
			KEY subscriber_user_id (subscriber_user_id),
			KEY status (status)
		) ENGINE=InnoDB {$charset};";

		$sql[] = "CREATE TABLE {$devices} (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			user_id bigint(20) unsigned NOT NULL,
			device_uuid char(36) NOT NULL,
			public_key longtext NOT NULL,
			status varchar(20) NOT NULL DEFAULT 'active',
			created_at datetime NOT NULL,
			last_seen_at datetime NULL,
			revoked_at datetime NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY device_uuid (device_uuid),
			KEY user_status (user_id,status)
		) ENGINE=InnoDB {$charset};";

		$sql[] = "CREATE TABLE {$device_challenges} (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			user_id bigint(20) unsigned NOT NULL,
			device_uuid char(36) NOT NULL,
			challenge_value char(43) NOT NULL,
			expires_at datetime NOT NULL,
			created_at datetime NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY user_device (user_id,device_uuid),
			KEY expires_at (expires_at)
		) ENGINE=InnoDB {$charset};";

		$sql[] = "CREATE TABLE {$device_nonces} (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			device_id bigint(20) unsigned NOT NULL,
			nonce_value varchar(64) NOT NULL,
			expires_at datetime NOT NULL,
			created_at datetime NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY device_nonce (device_id,nonce_value),
			KEY expires_at (expires_at)
		) ENGINE=InnoDB {$charset};";

		$sql[] = "CREATE TABLE {$applications} (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			user_id bigint(20) unsigned NOT NULL,
			pending_user_id bigint(20) unsigned NULL,
			proposed_name varchar(80) NOT NULL,
			description text NOT NULL,
			status varchar(20) NOT NULL DEFAULT 'pending',
			reviewed_by bigint(20) unsigned NULL,
			reviewed_at datetime NULL,
			created_at datetime NOT NULL,
			updated_at datetime NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY pending_user_id (pending_user_id),
			KEY user_id (user_id),
			KEY status_created (status,created_at)
		) ENGINE=InnoDB {$charset};";

		$sql[] = "CREATE TABLE {$audit} (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			actor_user_id bigint(20) unsigned NOT NULL DEFAULT 0,
			event_type varchar(64) NOT NULL,
			entity_type varchar(32) NOT NULL,
			entity_id bigint(20) unsigned NOT NULL DEFAULT 0,
			created_at datetime NOT NULL,
			PRIMARY KEY  (id),
			KEY event_type (event_type),
			KEY actor_created (actor_user_id,created_at)
		) ENGINE=InnoDB {$charset};";

		foreach ( $sql as $statement ) {
			dbDelta( $statement );
		}

		update_option( 'pfcc_schema_version', self::SCHEMA_VERSION, false );
	}
}
