(() => {
	'use strict';

	const config = window.PFCCConfig || {};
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
		const list = element('div', 'pfcc-creator-grid');
		rootNode.replaceChildren(heading, intro, list);

		const result = await api('creators');
		if (!Array.isArray(result.items) || result.items.length === 0) {
			list.append(element('p', 'pfcc-muted', 'No active Creator profiles are published yet.'));
			return;
		}

		result.items.forEach((creator) => {
			const card = element('article', 'pfcc-card');
			card.append(
				element('h3', '', creator.display_name || 'Creator'),
				element('p', 'pfcc-muted', creator.description || 'No description provided.')
			);
			list.append(card);
		});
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
	}

	async function submitApplication(form) {
		const status = form.querySelector('.pfcc-application-status');
		const button = form.querySelector('button[type="submit"]');
		const values = new FormData(form);
		button.disabled = true;
		status.textContent = 'Submitting…';
		try {
			const response = await fetch(apiUrl('creator-applications'), {
				method: 'POST',
				credentials: 'same-origin',
				headers: {
					'Accept': 'application/json',
					'Content-Type': 'application/json',
					'X-WP-Nonce': config.nonce || ''
				},
				body: JSON.stringify({
					proposed_name: String(values.get('proposed_name') || ''),
					description: String(values.get('description') || '')
				})
			});
			const payload = await response.json().catch(() => ({}));
			if (!response.ok) {
				throw new Error(payload.message || 'The application could not be submitted.');
			}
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
