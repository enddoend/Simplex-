<?php
/**
 * Restrict Content Pro membership adapter.
 *
 * @package PFCC_Encrypted_Chat
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Fail-closed adapter for a Subscriber's exact Creator membership level.
 *
 * This adapter intentionally does not treat any active RCP membership as
 * sufficient. It requires the user, object type, object ID and active state
 * to match. RCP API compatibility must still be integration-tested against
 * the site's installed RCP release.
 */
final class PFCC_Membership {

	/**
	 * Find the active membership for one exact RCP membership level.
	 *
	 * @param int $user_id Subscriber WordPress user ID.
	 * @param int $level_id Creator's configured RCP membership-level ID.
	 * @return object|null
	 */
	public function get_active_membership_for_level( $user_id, $level_id ) {
		$user_id  = absint( $user_id );
		$level_id = absint( $level_id );

		if ( ! $user_id || ! $level_id || ! function_exists( 'rcp_get_customer_by_user_id' ) ) {
			return null;
		}

		try {
			$customer = rcp_get_customer_by_user_id( $user_id );
			if ( ! is_object( $customer ) || ! is_callable( array( $customer, 'get_memberships' ) ) ) {
				return null;
			}

			$memberships = $customer->get_memberships();
			if ( ! is_iterable( $memberships ) ) {
				return null;
			}

			foreach ( $memberships as $membership ) {
				if ( ! is_object( $membership ) ) {
					continue;
				}

				$required_methods = array( 'get_user_id', 'get_object_type', 'get_object_id', 'is_active' );
				foreach ( $required_methods as $method ) {
					if ( ! is_callable( array( $membership, $method ) ) ) {
						continue 2;
					}
				}

				if ( (int) $membership->get_user_id() !== $user_id ) {
					continue;
				}

				if ( 'membership' !== (string) $membership->get_object_type() ) {
					continue;
				}

				if ( (int) $membership->get_object_id() !== $level_id ) {
					continue;
				}

				if ( true !== $membership->is_active() ) {
					continue;
				}

				return $membership;
			}
		} catch ( Throwable $error ) {
			// Membership API errors must never grant chat access.
			return null;
		}

		return null;
	}

	/**
	 * Check the exact active membership.
	 *
	 * @param int $user_id Subscriber WordPress user ID.
	 * @param int $level_id Creator's configured RCP membership-level ID.
	 * @return bool
	 */
	public function has_active_membership_for_level( $user_id, $level_id ) {
		return null !== $this->get_active_membership_for_level( $user_id, $level_id );
	}
}
