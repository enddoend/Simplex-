(() => {
	'use strict';

	const config = window.PFCCConfig || {};
	const currentUserId = Number(config.userId) || 0;
	const root = typeof config.restRoot === 'string' ? config.restRoot : '';

	function apiUrl(path) {
		if (!root || !path || path.startsWith('/') || path.includes('..')) {
			throw new Error('Invalid API path.');
		}
		return new URL(path, root).toString();
	}

	async function api(path) {
		const response = await fetch(apiUrl(path), {
			method: 'GET',
			credentials: 'same-origin',
			headers: {
				'Accept': 'application/json',
				'X-WP-Nonce': config.nonce || ''
			}
		});
		const payload = await response.json().catch(() => ({}));
		if (!response.ok) {
			throw new Error(payload.message || 'The request could not be completed.');
		}
		return payload;
	}

	async function signedApiPost(path, value) {
		if (!window.PFCCVaultStore || !window.PFCCDeviceClient) throw new Error('Device signing components are unavailable. Reload the page and try again.');
		const passphrase = window.prompt('Enter your local vault passphrase to authorize this contact action.');
		if (!passphrase) throw new Error('The contact action was cancelled.');
		const store = new window.PFCCVaultStore.VaultStore();
		try {
			const check = await store.get('vault/check', passphrase);
			if (!check || check.purpose !== 'pfcc-vault-check' || check.version !== 1) throw new Error('The local vault passphrase is incorrect.');
			const [records, deviceResponse] = await Promise.all([store.list(), api('devices')]);
			const activeIds = new Set((deviceResponse.items || []).filter((device) => device.status === 'active').map((device) => String(device.device_uuid).toLowerCase()));
			const keyRecord = records.find((record) => record.id.startsWith('device/p256/') && activeIds.has(record.id.slice('device/p256/'.length).toLowerCase()));
			if (!keyRecord) throw new Error('Register this browser under Trusted browsers before sending contact requests. A revoked or other-account device key cannot authorize this action.');
			const deviceUuid = keyRecord.id.slice('device/p256/'.length);
			const body = JSON.stringify(value || {});
			const signed = await window.PFCCDeviceClient.signRequest({ store, passphrase, deviceUuid, method: 'POST', route: '/pfcc/v1/' + path, body });
			const response = await fetch(apiUrl(path), {
				method: 'POST', credentials: 'same-origin',
				headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'X-WP-Nonce': config.nonce || '', ...signed.headers },
				body: signed.body
			});
			const payload = await response.json().catch(() => ({}));
			if (!response.ok) throw new Error(payload.message || 'The signed request could not be completed.');
			return payload;
		} finally { store.close(); }
	}


	async function signedApiGet(path) {
		if (!window.PFCCVaultStore || !window.PFCCDeviceClient) throw new Error('Device signing components are unavailable. Reload the page and try again.');
		const passphrase = window.prompt('Enter your local vault passphrase to verify chat access.');
		if (!passphrase) throw new Error('Chat access verification was cancelled.');
		const store = new window.PFCCVaultStore.VaultStore();
		try {
			const check = await store.get('vault/check', passphrase);
			if (!check || check.purpose !== 'pfcc-vault-check' || check.version !== 1) throw new Error('The local vault passphrase is incorrect.');
			const [records, deviceResponse] = await Promise.all([store.list(), api('devices')]);
			const activeIds = new Set((deviceResponse.items || []).filter((device) => device.status === 'active').map((device) => String(device.device_uuid).toLowerCase()));
			const keyRecord = records.find((record) => record.id.startsWith('device/p256/') && activeIds.has(record.id.slice('device/p256/'.length).toLowerCase()));
			if (!keyRecord) throw new Error('Register this browser under Trusted browsers before opening a conversation.');
			const deviceUuid = keyRecord.id.slice('device/p256/'.length);
			const signed = await window.PFCCDeviceClient.signRequest({ store, passphrase, deviceUuid, method: 'GET', route: '/pfcc/v1/' + path, body: '' });
			const response = await fetch(apiUrl(path), {
				method: 'GET',
				credentials: 'same-origin',
				headers: { 'Accept': 'application/json', 'X-WP-Nonce': config.nonce || '', ...signed.headers }
			});
			const payload = await response.json().catch(() => ({}));
			if (!response.ok) throw new Error(payload.message || 'Chat access could not be verified.');
			return payload;
		} finally { store.close(); }
	}

	function element(tag, className, text) {
		const node = document.createElement(tag);
		if (className) node.className = className;
		if (typeof text === 'string') node.textContent = text;
		return node;
	}

	function renderError(rootNode, error) {
		rootNode.replaceChildren(
			element('p', 'pfcc-notice pfcc-notice-error', error.message || 'Unable to load this view.')
		);
	}

	async function renderDirectory(rootNode) {
		const heading = element('h2', '', 'Creators');
		const intro = element('p', 'pfcc-muted', 'Discover active Creator profiles.');
		const searchForm = element('form', 'pfcc-directory-search');
		const searchInput = element('input');
		searchInput.type = 'search';
		searchInput.name = 'search';
		searchInput.maxLength = 100;
		searchInput.placeholder = 'Search Creators';
		searchInput.setAttribute('aria-label', 'Search Creator profiles');
		const searchButton = element('button', '', 'Search');
		searchButton.type = 'submit';
		searchForm.append(searchInput, searchButton);
		const summary = element('p', 'pfcc-muted', '');
		const list = element('div', 'pfcc-creator-grid');
		const pagination = element('nav', 'pfcc-pagination');
		pagination.setAttribute('aria-label', 'Creator directory pages');
		let currentPage = 1;
		let currentSearch = '';

		async function load(page, search) {
			currentPage = page;
			currentSearch = search;
			list.replaceChildren(element('p', 'pfcc-loading', 'Loading Creator profiles…'));
			summary.textContent = '';
			pagination.replaceChildren();
			const params = new URLSearchParams({ page: String(page) });
			if (search) params.set('search', search);
			const result = await api('creators?' + params.toString());
			list.replaceChildren();
			const items = Array.isArray(result.items) ? result.items : [];
			summary.textContent = result.total + (result.total === 1 ? ' Creator found.' : ' Creators found.');
			if (items.length === 0) {
				list.append(element('p', 'pfcc-muted', search ? 'No Creators match this search.' : 'No active Creator profiles are published yet.'));
			} else {
				items.forEach((creator) => {
					const card = element('article', 'pfcc-card');
					card.append(
						element('h3', '', creator.display_name || 'Creator'),
						element('p', 'pfcc-muted', creator.description || 'No description provided.')
					);
					if (config.loggedIn) {
						const requestButton = element('button', 'pfcc-page-button', 'Request contact');
						requestButton.type = 'button';
						const feedback = element('p', 'pfcc-muted', '');
						requestButton.addEventListener('click', async () => {
							requestButton.disabled = true;
							feedback.textContent = 'Sending request…';
							try {
								await signedApiPost('contacts', { creator_id: Number(creator.id) });
								feedback.textContent = 'Request sent. The Creator must approve it.';
							} catch (error) {
								feedback.textContent = error.message || 'The request could not be sent.';
								requestButton.disabled = false;
							}
						});
						card.append(requestButton, feedback);
					}
					list.append(card);
				});
			}

			const totalPages = Math.max(1, Number(result.total_pages) || 1);
			if (totalPages > 1) {
				const previous = element('button', 'pfcc-page-button', 'Previous');
				previous.type = 'button';
				previous.disabled = currentPage <= 1;
				previous.addEventListener('click', () => load(currentPage - 1, currentSearch).catch((error) => renderError(rootNode, error)));
				const next = element('button', 'pfcc-page-button', 'Next');
				next.type = 'button';
				next.disabled = currentPage >= totalPages;
				next.addEventListener('click', () => load(currentPage + 1, currentSearch).catch((error) => renderError(rootNode, error)));
				const pageLabel = element('span', 'pfcc-muted', 'Page ' + currentPage + ' of ' + totalPages);
				pagination.append(previous, pageLabel, next);
			}
		}

		searchForm.addEventListener('submit', (event) => {
			event.preventDefault();
			load(1, searchInput.value.trim()).catch((error) => renderError(rootNode, error));
		});
		rootNode.replaceChildren(heading, intro, searchForm, summary, list, pagination);
		await load(1, '');
	}

	async function renderContacts(rootNode) {
		const existing = rootNode.querySelector('[data-pfcc-contacts]');
		if (existing) existing.remove();
		const section = element('section', 'pfcc-card');
		section.dataset.pfccContacts = '1';
		section.append(element('h2', '', 'Contact requests'));
		const list = element('div', '');
		section.append(list);
		try {
			const result = await api('contacts');
			const items = Array.isArray(result.items) ? result.items : [];
			if (!items.length) {
				list.append(element('p', 'pfcc-muted', 'No contact requests or active relationships yet.'));
			}
			items.forEach((contact) => {
				const row = element('article', 'pfcc-card');
				const isCreator = Number(contact.creator_user_id) === currentUserId;
				const otherParty = isCreator ? 'Subscriber #' + contact.subscriber_user_id : (contact.display_name || 'Creator');
				row.append(element('h3', '', otherParty), element('p', 'pfcc-muted', 'Status: ' + contact.status));
				if (contact.status === 'approved') {
					row.append(element('p', contact.can_access_chat ? 'pfcc-notice' : 'pfcc-notice pfcc-notice-error', contact.can_access_chat ? 'Membership verified. Chat access can be enabled when the SimpleX engine is connected.' : 'Chat access is blocked: the required Creator membership is not currently active.'));
				}
				const actions = element('div', 'pfcc-pagination');
				const choices = contact.status === 'requested'
					? (isCreator ? [['approve', 'Approve'], ['reject', 'Reject']] : [['cancel', 'Cancel request']])
					: (isCreator && contact.status === 'approved' ? [['revoke', 'Revoke contact']] : []);
				choices.forEach(([decision, label]) => {
					const button = element('button', 'pfcc-page-button', label);
					button.type = 'button';
					button.addEventListener('click', async () => {
						button.disabled = true;
						try {
							await signedApiPost('contacts/' + Number(contact.id) + '/transition', { decision });
							await renderContacts(rootNode);
						} catch (error) {
							button.disabled = false;
							row.append(element('p', 'pfcc-notice pfcc-notice-error', error.message || 'The contact action failed.'));
						}
					});
					actions.append(button);
				});
				row.append(actions);
				list.append(row);
			});
		} catch (error) {
			list.append(element('p', 'pfcc-notice pfcc-notice-error', error.message || 'Contact requests could not be loaded.'));
		}
		rootNode.append(section);
	}

	async function renderConversationPanel(section, sessionStore, browserCapabilities) {
		const panel = element('section', 'pfcc-card pfcc-conversation-panel');
		panel.dataset.pfccConversationPanel = '1';
		panel.append(element('h2', '', 'Conversations'));
		panel.append(element('p', 'pfcc-muted', 'Only approved contacts with an active membership gate are listed here. Messages remain hidden until the original SimpleX decryption engine is connected.'));
		const feedback = element('p', 'pfcc-vault-status', 'Loading approved conversations…');
		feedback.setAttribute('role', 'status');
		feedback.setAttribute('aria-live', 'polite');
		const search = element('input', 'pfcc-conversation-search');
		search.type = 'search';
		search.placeholder = 'Search approved contacts';
		search.setAttribute('aria-label', 'Search approved conversations');
		search.hidden = true;
		const count = element('p', 'pfcc-conversation-count', '');
		count.setAttribute('role', 'status');
		count.setAttribute('aria-live', 'polite');
		const selector = element('div', 'pfcc-conversation-list');
		selector.setAttribute('role', 'group');
		selector.setAttribute('aria-label', 'Approved conversations');
		const thread = element('div', 'pfcc-thread-view');
		panel.append(feedback, search, count, selector, thread);
		section.append(panel);

		if (!browserCapabilities || !browserCapabilities.ratchetCoordinationReady || !window.PFCCRatchetLock || !window.PFCCEncryptedThreadStore || !window.PFCCThreadView) {
			feedback.textContent = 'Conversation storage is unavailable in this browser. Ratchet operations remain disabled until exclusive Web Locks support is available.';
			return;
		}

		let threadStore;
		try {
			if (!window.PFCCChatAccessGuard || typeof window.PFCCChatAccessGuard.create !== 'function') {
				throw new Error('Server-authoritative chat access guard is unavailable.');
			}
			const accessGuard = window.PFCCChatAccessGuard.create({
				authorize: async (contactId) => {
					const response = await signedApiGet('contacts/' + contactId + '/chat-access');
					return response && response.data;
				}
			});
			const lock = new window.PFCCRatchetLock.RatchetLock();
			threadStore = new window.PFCCEncryptedThreadStore.EncryptedThreadStore({
				sessionStore,
					withLock: (name, operation) => lock.run(name, operation)
			});
			const response = await api('contacts');
			const contacts = Array.isArray(response.items) ? response.items.filter((contact) =>
				contact && contact.status === 'approved' && contact.can_access_chat === true &&
					Number.isSafeInteger(Number(contact.id)) && Number(contact.id) > 0
			) : [];
			selector.replaceChildren();
			if (!contacts.length) {
				feedback.textContent = 'No approved conversations currently have active membership access.';
				return;
			}
			feedback.textContent = 'Select an approved contact. No message can be sent until the SimpleX engine is connected.';
			search.hidden = false;
			function filterContacts() {
				const query = search.value.trim().toLocaleLowerCase();
				let visible = 0;
				const buttons = Array.from(selector.querySelectorAll('button'));
				buttons.forEach((button) => {
					const matches = button.dataset.searchLabel.includes(query);
					button.hidden = !matches;
					if (matches) visible += 1;
				});
				const total = buttons.length;
				count.textContent = query ? visible + ' of ' + total + ' contacts' : total + (total === 1 ? ' approved contact' : ' approved contacts');
				noMatches.hidden = visible !== 0;
			}
			const noMatches = element('p', 'pfcc-conversation-empty', 'No contacts match your search.');
			noMatches.hidden = true;
			selector.after(noMatches);
			let openSequence = 0;
			search.addEventListener('input', filterContacts);
			async function openContact(contact, button) {
				const sequence = ++openSequence;
				selector.querySelectorAll('button').forEach((item) => {
					item.disabled = false;
					item.setAttribute('aria-pressed', item === button ? 'true' : 'false');
				});
				button.disabled = true;
				thread.replaceChildren(element('p', 'pfcc-muted', 'Rechecking membership access…'));
				try {
					// Re-authorize every guarded operation; no membership grant is cached.
					await accessGuard.run(Number(contact.id), async ({ signal }) => {
						if (signal.aborted) throw new Error('Chat access was revoked.');
						const latest = await api('contacts');
					if (sequence !== openSequence) return;
					const current = Array.isArray(latest.items)
						? latest.items.find((item) => item && Number(item.id) === Number(contact.id))
						: null;
					if (!current || current.status !== 'approved' || current.can_access_chat !== true) {
						accessGuard.invalidate(Number(contact.id), 'membership-or-contact-revoked');
						button.remove();
						filterContacts();
						thread.replaceChildren(element('p', 'pfcc-notice pfcc-notice-error', 'Access denied. This contact is no longer approved or the required membership is inactive.'));
						feedback.textContent = 'Membership access changed. The conversation has been locked.';
						return;
					}
					thread.replaceChildren(element('p', 'pfcc-muted', 'Loading encrypted local thread…'));
					const records = await threadStore.list(Number(current.id), 100);
					if (sequence !== openSequence) return;
					if (!records.length) {
						thread.replaceChildren(element('p', 'pfcc-muted', 'No messages are stored locally for this contact yet.'));
						return;
					}
					// Render off-DOM: a slower decrypt/render from an older selection must
					// never overwrite the conversation selected more recently.
					const stagedThread = element('div', 'pfcc-thread-staging');
					await window.PFCCThreadView.render(stagedThread, records, null);
					if (sequence !== openSequence) return;
					thread.replaceChildren(...Array.from(stagedThread.childNodes));
					});
				} catch (error) {
					if (sequence !== openSequence) return;
					button.disabled = false;
					thread.replaceChildren(element('p', 'pfcc-notice pfcc-notice-error', error.message || 'The encrypted thread could not be opened.'));
				}
			}
			contacts.forEach((contact) => {
				const button = element('button', 'pfcc-page-button pfcc-conversation-contact',
					Number(contact.creator_user_id) === currentUserId
						? 'Subscriber #' + String(contact.subscriber_user_id)
						: (contact.display_name || 'Creator'));
				button.type = 'button';
				button.dataset.searchLabel = button.textContent.toLocaleLowerCase();
				button.setAttribute('aria-pressed', 'false');
				button.addEventListener('click', () => openContact(contact, button));
				selector.append(button);
			});
			filterContacts();
		} catch (error) {
			feedback.textContent = error.message || 'Approved conversations could not be loaded.';
		}
	}

	async function renderDeviceManager(section, store) {
		const manager = element('div', 'pfcc-device-manager');
		manager.append(element('h3', '', 'Trusted browsers'));
		manager.append(element('p', 'pfcc-muted', 'Register this browser with a P-256 signing key. The private key is stored only in your encrypted local vault; WordPress receives the public key.'));
		const passLabel = element('label', '', 'Vault passphrase to authorize device registration');
		const passInput = element('input');
		passInput.type = 'password';
		passInput.minLength = 12;
		passInput.autocomplete = 'current-password';
		passLabel.append(passInput);
		const register = element('button', '', 'Register this browser');
		register.type = 'button';
		const feedback = element('p', 'pfcc-vault-status', '');
		const list = element('div', 'pfcc-device-list');
		manager.append(passLabel, register, feedback, list);

		async function loadDevices() {
			const result = await api('devices');
			list.replaceChildren();
			const devices = Array.isArray(result.items) ? result.items : [];
			if (!devices.length) list.append(element('p', 'pfcc-muted', 'No browsers are registered yet.'));
			devices.forEach((device) => {
				const row = element('article', 'pfcc-device-row');
				const label = element('p', '', 'Device ' + String(device.device_uuid).slice(0, 8) + ' · ' + String(device.status));
				row.append(label);
				if (device.status === 'active') {
					const revoke = element('button', 'pfcc-page-button', 'Revoke');
					revoke.type = 'button';
					revoke.addEventListener('click', async () => {
						revoke.disabled = true;
						try {
							const response = await fetch(apiUrl('devices/' + Number(device.id) + '/revoke'), {
								method: 'POST', credentials: 'same-origin',
								headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'X-WP-Nonce': config.nonce || '' },
								body: '{}'
							});
							const payload = await response.json().catch(() => ({}));
							if (!response.ok) throw new Error(payload.message || 'Device revocation failed.');
							await loadDevices();
						} catch (error) {
							revoke.disabled = false;
							feedback.textContent = error.message || 'Device revocation failed.';
						}
					});
					row.append(revoke);
				}
				list.append(row);
			});
		}

		register.addEventListener('click', async () => {
			const passphrase = passInput.value;
			if (passphrase.length < 12) {
				feedback.textContent = 'Enter your vault passphrase (at least 12 characters).';
				return;
			}
			register.disabled = true;
			feedback.textContent = 'Verifying vault and registering this browser…';
			try {
				const check = await store.get('vault/check', passphrase);
				if (!check || check.purpose !== 'pfcc-vault-check' || check.version !== 1) throw new Error('Vault passphrase could not be verified.');
				if (!window.PFCCDeviceClient) throw new Error('Device enrollment module is unavailable.');
				const result = await window.PFCCDeviceClient.enroll({
					store, passphrase, restRoot: root, nonce: config.nonce || ''
				});
				feedback.textContent = 'This browser is registered. Device ID: ' + result.id + '.';
				passInput.value = '';
				await loadDevices();
			} catch (error) {
				feedback.textContent = error.message || 'Device registration failed.';
			} finally {
				register.disabled = false;
			}
		});
		try {
			await loadDevices();
		} catch (error) {
			list.append(element('p', 'pfcc-muted', error.message || 'Device list could not be loaded.'));
		}
		section.append(manager);
	}

	async function renderLocalVault(rootNode) {
		const section = element('section', 'pfcc-card pfcc-vault');
		const heading = element('h2', '', 'Local encrypted vault');
		const intro = element('p', 'pfcc-muted', 'Create a separate passphrase for encrypted data stored in this browser. This is not your WordPress password and does not create a SimpleX identity.');
		const status = element('p', 'pfcc-vault-status', 'Checking local browser storage…');
		const form = element('form', 'pfcc-vault-form');
		const passphraseLabel = element('label', '', 'Vault passphrase');
		const passphrase = element('input');
		passphrase.type = 'password';
		passphrase.name = 'passphrase';
		passphrase.minLength = 12;
		passphrase.required = true;
		passphrase.autocomplete = 'current-password';
		passphraseLabel.append(passphrase);
		const confirmLabel = element('label', '', 'Confirm passphrase');
		const confirmation = element('input');
		confirmation.type = 'password';
		confirmation.name = 'confirm';
		confirmation.minLength = 12;
		confirmation.required = true;
		confirmation.autocomplete = 'new-password';
		confirmLabel.append(confirmation);
		const submit = element('button', '', 'Unlock vault');
		submit.type = 'submit';
		const lock = element('button', 'pfcc-vault-lock', 'Close vault panel');
		lock.type = 'button';
		lock.hidden = true;
		let store;
		let browserCapabilities;
		let lifecycle = null;
		let protocolSession = null;
		let agentVaultBridge = null;
		let protocolClosePromise = Promise.resolve();
		let creating = false;

		function closeProtocolSession() {
			const activeBridge = agentVaultBridge;
			const activeSession = protocolSession;
			agentVaultBridge = null;
			protocolSession = null;
			if (!activeBridge && !activeSession) return protocolClosePromise;
			const closing = activeBridge && typeof activeBridge.close === 'function'
				? activeBridge.close()
				: (activeSession && typeof activeSession.close === 'function' ? activeSession.close() : Promise.resolve());
			// A failed shutdown stays observable so another key session cannot
			// silently open while the previous session may still be alive.
			protocolClosePromise = Promise.resolve(closing);
			protocolClosePromise.catch(() => { /* The next unlock reports this failure. */ });
			return protocolClosePromise;
		}

		function showLocked(message) {
			closeProtocolSession();
			if (lifecycle && !lifecycle.isLocked()) lifecycle.lock('manual');
			const deviceManager = section.querySelector('.pfcc-device-manager');
			if (deviceManager) deviceManager.remove();
			const conversationPanel = section.querySelector('[data-pfcc-conversation-panel]');
			if (conversationPanel) conversationPanel.remove();
			form.hidden = false;
			confirmation.hidden = !creating;
			confirmLabel.hidden = !creating;
			submit.textContent = creating ? 'Create local vault' : 'Unlock vault';
			lock.hidden = true;
			passphrase.value = '';
			confirmation.value = '';
			status.textContent = message || (creating ? 'Choose a strong passphrase of at least 12 characters.' : 'Enter your local vault passphrase to unlock it in this tab.');
		}

		function showUnlocked() {
			if (lifecycle) {
				lifecycle.unlock();
				// A hidden document is rejected by the lifecycle controller; do not
				// continue by rendering an unlocked panel after its lock callback.
				if (lifecycle.isLocked()) {
					closeProtocolSession();
					return;
				}
			}
			form.hidden = true;
			lock.hidden = false;
			status.textContent = browserCapabilities && !browserCapabilities.ratchetCoordinationReady
				? 'Encrypted vault session is open in this tab. Web Locks is unavailable, so ratchet operations remain disabled. No SimpleX identity or network connection has been created.'
				: 'Encrypted vault session is open in this tab and will close on timeout, page hiding, navigation, or a lock from another tab. No SimpleX identity or network connection has been created.';
			if (!section.querySelector('.pfcc-device-manager')) renderDeviceManager(section, store);
			if (!section.querySelector('[data-pfcc-conversation-panel]') && protocolSession) {
				renderConversationPanel(section, protocolSession, browserCapabilities).catch((error) => {
					const panel = section.querySelector('[data-pfcc-conversation-panel]');
					if (panel) panel.append(element('p', 'pfcc-notice pfcc-notice-error', error.message || 'Conversation panel initialization failed.'));
				});
			}
		}

		try {
			if (!window.PFCCVaultStore || !window.PFCCVaultCrypto) {
				throw new Error('Local vault components are unavailable.');
			}
			if (!window.PFCCBrowserCapabilities) {
				throw new Error('Browser security diagnostics are unavailable. Reload the page or update the plugin.');
			}
			if (!window.PFCCVaultLifecycle || !currentUserId) {
				throw new Error('Account-scoped vault lifecycle controls are unavailable. Reload the page or sign in again.');
			}
			browserCapabilities = window.PFCCBrowserCapabilities.requireVaultSupport(window);
			lifecycle = window.PFCCVaultLifecycle.create({
				accountId: currentUserId,
				onLock: (reason) => {
					const messages = {
						'idle-timeout': 'Vault panel locked after inactivity. Enter your passphrase to continue.',
						'page-hidden': 'Vault panel locked because this page became hidden.',
						'pagehide': 'Vault panel locked as this page was closed or navigated away from.',
						'another-tab-locked': 'Vault panel locked because another tab locked this account vault.',
						'manual': 'Vault panel closed.'
					};
					showLocked(messages[reason] || 'Vault panel locked.');
				}
			});
			lifecycle.start();
			if (!browserCapabilities.ratchetCoordinationReady) {
				intro.textContent += ' This browser does not support Web Locks; future SimpleX ratchet operations will be disabled here to prevent cross-tab state races.';
			}
			store = new window.PFCCVaultStore.VaultStore();
			const records = await store.list();
			const hasCheckRecord = records.some((record) => record.id === 'vault/check');
			if (!hasCheckRecord && records.length > 0) {
				throw new Error('Encrypted records exist but the vault check record is missing. Initialization was stopped to protect existing data.');
			}
			creating = !hasCheckRecord;
			confirmation.hidden = !creating;
			confirmLabel.hidden = !creating;
			submit.textContent = creating ? 'Create local vault' : 'Unlock vault';
			status.textContent = creating ? 'Choose a separate passphrase to initialize encrypted local storage.' : 'Enter your local vault passphrase to unlock this browser vault.';
		} catch (error) {
			form.hidden = true;
			status.textContent = error.message || 'Local encrypted storage is unavailable in this browser.';
		}

		form.append(passphraseLabel, confirmLabel, submit);
		lock.addEventListener('click', () => showLocked('Vault panel closed.'));
		form.addEventListener('submit', async (event) => {
			event.preventDefault();
			const value = passphrase.value;
			if (value.length < 12) {
				status.textContent = 'Use a passphrase with at least 12 characters.';
				return;
			}
			submit.disabled = true;
			status.textContent = creating ? 'Creating encrypted local vault…' : 'Unlocking local vault…';
			try {
				if (creating) {
					if (value !== confirmation.value) {
						throw new Error('The passphrases do not match.');
					}
					await store.put('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, value);
					creating = false;
				}
				// Keep decrypted protocol records available only through the vault's
				// non-extractable in-memory key session. The lifecycle callback closes it.
				// Do not open a new key session until a previous lock has drained.
				// A rejected shutdown remains fail-closed for this page lifetime.
				await protocolClosePromise;
				protocolSession = await store.unlockProtocolStore(value);
				if (lifecycle && lifecycle.isLocked()) {
					await protocolSession.close();
					protocolSession = null;
					return;
				}
				// The Agent bridge owns shutdown of this key-bearing session and
				// serializes its namespaced records across same-origin tabs.
				if (window.PFCCSimplexWebLockProvider && window.PFCCSimplexAgentVaultBridge &&
					browserCapabilities.ratchetCoordinationReady) {
					const lockProvider = window.PFCCSimplexWebLockProvider.create();
					agentVaultBridge = window.PFCCSimplexAgentVaultBridge.create({
						sessionStore: protocolSession,
						withLock: lockProvider.withLock
					});
				}
				passphrase.value = '';
				confirmation.value = '';
				showUnlocked();
			} catch (error) {
				if (protocolSession) {
					closeProtocolSession();
					if (lifecycle && !lifecycle.isLocked()) lifecycle.lock('manual');
				}
				status.textContent = error.message || 'The local vault could not be unlocked.';
			} finally {
				submit.disabled = false;
			}
		});
		section.append(heading, intro, status, form, lock);
		rootNode.append(section);
		if (store && !form.hidden) { /* Device controls are shown after vault unlock. */ }
		
	}

	async function renderDashboard(rootNode) {
		rootNode.replaceChildren(element('p', 'pfcc-loading', 'Loading your workspace…'));
		const [me, status] = await Promise.all([api('me'), api('status')]);

		const header = element('header', 'pfcc-header');
		header.append(
			element('p', 'pfcc-eyebrow', 'PRIVATE CONNECTIONS'),
			element('h1', '', 'Encrypted Chat'),
			element('p', 'pfcc-muted', 'Your account and Creator workspace.')
		);

		const grid = element('div', 'pfcc-stat-grid');
		const creatorState = me.roles && me.roles.creator ? 'Creator access active' : 'Subscriber workspace';
		const engineState = status.simplex_engine === 'not_selected' ? 'SimpleX engine not connected' : status.simplex_engine;
		[
			['Account', creatorState],
			['Messaging engine', engineState],
			['Membership', status.membership_integration === 'not_configured' ? 'RCP setup pending' : status.membership_integration]
		].forEach(([label, value]) => {
			const card = element('section', 'pfcc-card');
			card.append(element('p', 'pfcc-eyebrow', label), element('p', 'pfcc-stat-value', value));
			grid.append(card);
		});

		const note = element('p', 'pfcc-notice', 'The WordPress foundation is online. Secure chat is not enabled until a compatible browser SimpleX engine and the membership authorization flow have been integrated and tested.');
		const link = element('a', 'pfcc-link', 'Browse Creators');
		link.href = '#pfcc-creators';
		link.addEventListener('click', (event) => {
			event.preventDefault();
			renderDirectory(rootNode).catch((error) => renderError(rootNode, error));
		});

		rootNode.replaceChildren(header, grid, note, link);
		renderLocalVault(rootNode);
		renderContacts(rootNode);
	}

	async function submitApplication(form) {
		const status = form.querySelector('.pfcc-application-status');
		const button = form.querySelector('button[type="submit"]');
		const values = new FormData(form);
		button.disabled = true;
		status.textContent = 'Submitting…';
		try {
			await signedApiPost('creator-applications', {
				proposed_name: String(values.get('proposed_name') || ''),
				description: String(values.get('description') || '')
			});
			status.textContent = 'Application submitted. Creator access is not active until an administrator reviews it.';
			form.reset();
		} catch (error) {
			status.textContent = error.message || 'The application could not be submitted.';
		} finally {
			button.disabled = false;
		}
	}

	async function loadApplicationState(rootNode) {
		const form = rootNode.querySelector('.pfcc-application-form');
		if (!form) return;
		const status = form.querySelector('.pfcc-application-status');
		const button = form.querySelector('button[type="submit"]');
		try {
			const result = await api('creator-applications/me');
			const application = result.application;
			if (!application) return;
			if (application.status === 'pending') {
				status.textContent = 'Your application is awaiting administrator review.';
				button.disabled = true;
			} else {
				status.textContent = 'Your latest application status: ' + String(application.status);
			}
		} catch (error) {
			status.textContent = 'Application status could not be loaded.';
		}
	}

	function bootApplicationForms() {
		document.querySelectorAll('[data-pfcc-application-form]').forEach((rootNode) => {
			loadApplicationState(rootNode);
			const form = rootNode.querySelector('form');
			if (!form) return;
			form.addEventListener('submit', (event) => {
				event.preventDefault();
				submitApplication(form);
			});
		});
	}

	function boot() {
		bootApplicationForms();
		document.querySelectorAll('[data-pfcc-app]').forEach((rootNode) => {
			const view = rootNode.dataset.pfccApp;
			const task = view === 'directory' ? renderDirectory(rootNode) : renderDashboard(rootNode);
			task.catch((error) => renderError(rootNode, error));
		});
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', boot, { once: true });
	} else {
		boot();
	}
})();
