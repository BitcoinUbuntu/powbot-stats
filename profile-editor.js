/**
 * PoWBoT Profile Editor with Auto-Save
 *
 * Features:
 * - Auto-save to localStorage every 30 seconds
 * - Draft restoration on page load
 * - Session expiry warnings
 * - OTP authentication via Telegram
 */

const API_BASE = 'https://api.powbot.africa';
const AUTO_SAVE_INTERVAL = 30000; // 30 seconds
const SESSION_WARNING_TIME = 5 * 60 * 1000; // 5 minutes before expiry

// State
let currentProject = null;
let currentProjectData = null;
let currentSessionId = null;
let sessionExpiryTime = null;
let autoSaveTimer = null;
let expiryCheckTimer = null;
let messageTimeout = null;

// LocalStorage keys
const DRAFT_KEY_PREFIX = 'powbot_profile_draft_';
const SESSION_KEY = 'powbot_session_id';
const SESSION_EXPIRY_KEY = 'powbot_session_expiry';
const SESSION_PROJECT_KEY = 'powbot_session_project';

/**
 * Initialize profile editor for a project
 */
function initProfileEditor(projectName, projectData) {
    currentProject = projectName;
    currentProjectData = projectData;

    // Populate form with existing member data
    populateFormWithMemberData(projectData);

    // Check for existing session
    const storedSessionId = sessionStorage.getItem(SESSION_KEY);
    const storedExpiry = sessionStorage.getItem(SESSION_EXPIRY_KEY);
    const storedProject = sessionStorage.getItem(SESSION_PROJECT_KEY);

    if (storedSessionId && storedExpiry && storedProject) {
        // Validate project matches
        if (storedProject !== projectName) {
            clearSession();
            showError('This session is for a different project. Please sign in.');
            updateEditorUI();
            return;
        }

        const expiryTime = new Date(storedExpiry);
        if (expiryTime > new Date()) {
            // Session still valid
            currentSessionId = storedSessionId;
            sessionExpiryTime = expiryTime;
            startExpiryMonitoring();
        } else {
            // Session expired, clear it
            clearSession();
        }
    }

    // Restore draft if exists (overwrites existing data)
    restoreDraft();

    // Update UI based on session state
    updateEditorUI();

    // Fallback: ensure UI updates even if there's a timing issue
    setTimeout(updateEditorUI, 100);
}

/**
 * Start OTP authentication flow
 */
let otpRequestInFlight = false;

async function startOTPAuth() {
    if (otpRequestInFlight) return;
    if (!currentProject) {
        showError('No project selected. Open the editor from your project’s profile page.');
        return;
    }

    // "Get a new code" can be pressed with the box hidden: bring it back to type in
    const username = telegramUsernameTyped();
    if (!username) {
        const box = document.getElementById('telegram-verification');
        if (box) box.classList.remove('hidden');
        const input = document.getElementById('telegram-username-input');
        if (input) input.focus();
        showError('Type the project lead’s Telegram username first, then choose Send code.');
        return;
    }

    otpRequestInFlight = true;
    try {
        showMessage('Sending a code to your Telegram…', 'info');

        const response = await fetch(`${API_BASE}/auth/otp/init`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ project_name: currentProject, telegram_username: username })
        });

        if (!response.ok) {
            // The API's own words are written for the visitor: show them as they are
            let detail = '';
            try { detail = (await response.json()).detail || ''; } catch (e) { /* no body */ }
            const error = new Error(detail || 'Failed to send OTP');
            error.fromApi = Boolean(detail);
            const input = document.getElementById('telegram-username-input');
            if (input && response.status === 403) input.setAttribute('aria-invalid', 'true');
            throw error;
        }

        const data = await response.json();
        currentSessionId = data.session_id;

        // Show OTP input modal
        showOTPModal();

    } catch (error) {
        console.error('OTP init error:', error);
        showError(error.fromApi ? error.message : 'Could not send the code (' + error.message + '). Try again in a moment.');
    } finally {
        otpRequestInFlight = false;
    }
}

/**
 * Verify OTP code
 */
async function verifyOTP(otpCode) {
    if (!currentSessionId) {
        showError('No sign-in in progress. Send a new code first.');
        return;
    }

    try {
        const response = await fetch(`${API_BASE}/auth/otp/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                session_id: currentSessionId,
                otp_code: otpCode
            })
        });

        const data = await response.json();

        if (!response.ok || !data.verified) {
            showError(data.message || 'That code did not work. Check it and try again.');
            return false;
        }

        // Success! Store session
        sessionExpiryTime = new Date(Date.now() + 2 * 60 * 60 * 1000); // 2 hours
        sessionStorage.setItem(SESSION_KEY, currentSessionId);
        sessionStorage.setItem(SESSION_EXPIRY_KEY, sessionExpiryTime.toISOString());
        sessionStorage.setItem(SESSION_PROJECT_KEY, currentProject);

        showMessage('Signed in. You can edit your profile now.', 'success');
        hideOTPModal();

        // Check if profile needs claiming
        await checkAndClaimProfile();

        // Start monitoring session expiry
        startExpiryMonitoring();

        // Update UI
        updateEditorUI();

        // Start auto-save
        startAutoSave();

        return true;

    } catch (error) {
        console.error('OTP verify error:', error);
        showError('Could not check the code (' + error.message + '). Try again in a moment.');
        return false;
    }
}

/**
 * Check if profile is claimed, claim if not
 */
async function checkAndClaimProfile() {
    try {
        const statusResponse = await fetch(
            `${API_BASE}/profiles/${encodeURIComponent(currentProject)}/status`
        );
        const status = await statusResponse.json();

        if (!status.claimed) {
            // Claim the profile
            const claimResponse = await fetch(
                `${API_BASE}/profiles/${encodeURIComponent(currentProject)}/claim`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ session_id: currentSessionId })
                }
            );

            if (!claimResponse.ok) {
                const error = await claimResponse.json();
                console.error('Claim failed:', error);
            }
        }
    } catch (error) {
        console.error('Profile claim check error:', error);
    }
}

/**
 * Auto-save draft to localStorage
 */
function saveDraft() {
    if (!currentProject) return;

    // Only what the lead changed, each with the value it was changed from. Saving the
    // whole pre-filled form brought back old values: an address an admin had since
    // corrected, or one the lead had changed from another device (audit, 17 Dec 2026).
    const edits = formEdits();
    const draftKey = DRAFT_KEY_PREFIX + currentProject;
    if (Object.keys(edits).length === 0) {
        localStorage.removeItem(draftKey);           // nothing changed, or changed back
        return;
    }
    localStorage.setItem(draftKey, JSON.stringify({
        version: 2,
        data: edits,
        savedAt: new Date().toISOString()
    }));

    // Show save indicator
    showSaveIndicator();
}

/**
 * The text fields the lead has changed: { field: { value, was } }, where `was` is the
 * member's value the change was made against. An emptied field has value ''.
 */
function formEdits() {
    const form = document.getElementById('profile-edit-form');
    if (!form) return {};
    const edits = {};
    for (const [field, before] of Object.entries(memberFormValues(currentProjectData))) {
        const input = form.querySelector(`[name="${field}"]`);
        if (!input) continue;
        let value = input.value.trim();
        if (field === 'x_username') value = value.replace(/^@/, '');   // stored without @
        const was = String(before || '').trim();
        if (value !== was) edits[field] = { value, was };
    }
    return edits;
}

/**
 * The member's current values, keyed by form field name. The form starts from these,
 * and a submit sends only the fields that differ from them.
 */
function memberFormValues(member) {
    member = member || {};
    return {
        'tagline': member.tagline || '',
        'description': member.description || '',
        'city': member.city || '',
        'country': member.country || '',
        'website': member.website || '',
        'x_username': (member.x_profile || '').replace(/^@/, ''), // Remove @ prefix if present
        'npub': member.npub || '',
        'btcmap_url': member.btcmap_url || '',
        'lightning_address': member.lightning_address || '',
        'onchain_address': member.onchain_address || '',
        'btcpay_campaign': member.btcpay_campaign || '',
        'geyser_campaign': member.geyser_campaign || ''
    };
}

/**
 * Populate form fields with existing member data
 */
function populateFormWithMemberData(member) {
    if (!member) return;

    const form = document.getElementById('profile-edit-form');
    if (!form) return;

    // Populate each field
    for (const [fieldName, value] of Object.entries(memberFormValues(member))) {
        const field = form.querySelector(`[name="${fieldName}"]`);
        if (field && value) {
            field.value = value;
            // Trigger input event to update character counters
            field.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }
}

/**
 * Restore draft from localStorage
 */
function restoreDraft() {
    if (!currentProject) return;

    const draftKey = DRAFT_KEY_PREFIX + currentProject;
    const draftJson = localStorage.getItem(draftKey);

    if (!draftJson) return;

    try {
        const draft = JSON.parse(draftJson);
        const form = document.getElementById('profile-edit-form');

        if (!form) return;

        // Check if draft is newer than published data
        const draftSavedAt = new Date(draft.savedAt);
        const lastUpdated = currentProjectData?.last_updated
            ? new Date(currentProjectData.last_updated)
            : new Date(0); // Treat missing last_updated as very old

        if (draftSavedAt <= lastUpdated) {
            // Draft is older than published data - discard it
            console.log('Discarding stale draft (saved:', draftSavedAt.toISOString(), 'vs published:', lastUpdated.toISOString(), ')');
            clearDraft();
            return;
        }

        // Drafts from before 17 Dec 2026 hold the whole form, not just the edits: they
        // could bring back values corrected since, so they are dropped
        if (draft.version !== 2) {
            clearDraft();
            return;
        }

        // Restore each edit only if the member's value is still the one it was made
        // against: a value changed since (an admin's fix, a change sent from another
        // device) wins over the old draft
        const now = memberFormValues(currentProjectData);
        let restored = 0;
        for (const [key, edit] of Object.entries(draft.data)) {
            const field = form.querySelector(`[name="${key}"]`);
            if (!field || !edit || String(now[key] || '').trim() !== edit.was) continue;
            field.value = edit.value;
            field.dispatchEvent(new Event('input', { bubbles: true }));   // character counters
            restored++;
        }
        console.log('Draft from', draftSavedAt.toISOString(), ':', restored, 'of', Object.keys(draft.data).length, 'edits restored');
        if (restored === 0) {
            clearDraft();
            return;
        }

        // Only show restoration message if user is authenticated
        if (currentSessionId && sessionExpiryTime && new Date() < sessionExpiryTime) {
            showMessage(
                `Draft restored from ${draftSavedAt.toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC`,
                'info',
                5000
            );
        }

    } catch (error) {
        console.error('Failed to restore draft:', error);
    }
}

/**
 * Clear draft after successful submission
 */
function clearDraft() {
    if (!currentProject) return;

    const draftKey = DRAFT_KEY_PREFIX + currentProject;
    localStorage.removeItem(draftKey);
}

/**
 * Clear all form state (draft, previews, file inputs)
 * Used after successful submission and by Reset Form button
 */
function clearFormState() {
    // Clear localStorage draft
    clearDraft();

    // Clear all file inputs
    const logoInput = document.getElementById('edit-logo');
    const galleryInput = document.getElementById('gallery-upload');
    if (logoInput) logoInput.value = '';
    if (galleryInput) galleryInput.value = '';

    // Hide all previews
    const logoPreview = document.getElementById('logo-preview');
    const uploadPreviewGrid = document.getElementById('upload-preview-grid');
    if (logoPreview) logoPreview.style.display = 'none';
    if (uploadPreviewGrid) {
        uploadPreviewGrid.innerHTML = '';
        uploadPreviewGrid.classList.add('hidden');
    }

    // Gallery state lives in profile-edit.html as top-level `let` bindings.
    // Those are shared between scripts by name but are NOT properties of
    // window, so the old `window.newGalleryFiles = []` never reset anything.

    // Uploads that were just submitted: forget them so they are never re-sent
    if (typeof newGalleryFiles !== 'undefined') {
        newGalleryFiles = [];
    }

    // Existing images: back to "keep all", the state the page loaded in.
    // (An empty keep-list would tell the next submit to remove every image.)
    if (typeof galleryToKeep !== 'undefined' && typeof currentGalleryImages !== 'undefined') {
        galleryToKeep = [...currentGalleryImages];
        if (typeof renderGallery === 'function') renderGallery();          // also syncs #keep-gallery-images
        if (typeof updateGalleryCounter === 'function') updateGalleryCounter();
    }
}

/**
 * Start auto-save timer
 */
function startAutoSave() {
    // Clear existing timer
    if (autoSaveTimer) {
        clearInterval(autoSaveTimer);
    }

    // Save immediately
    saveDraft();

    // Then save every 30 seconds
    autoSaveTimer = setInterval(() => {
        saveDraft();
    }, AUTO_SAVE_INTERVAL);
}

/**
 * Stop auto-save
 */
function stopAutoSave() {
    if (autoSaveTimer) {
        clearInterval(autoSaveTimer);
        autoSaveTimer = null;
    }
}

/**
 * Start monitoring session expiry
 */
function startExpiryMonitoring() {
    // Clear existing timer
    if (expiryCheckTimer) {
        clearInterval(expiryCheckTimer);
    }

    // Check every minute
    expiryCheckTimer = setInterval(() => {
        if (!sessionExpiryTime) return;

        const now = new Date();
        const timeRemaining = sessionExpiryTime - now;

        if (timeRemaining <= 0) {
            // Session expired
            handleSessionExpiry();
        } else if (timeRemaining <= SESSION_WARNING_TIME) {
            // Show warning
            showExpiryWarning(Math.floor(timeRemaining / 60000)); // minutes
        }
    }, 60000); // Check every minute
}

/**
 * Handle session expiry
 */
function handleSessionExpiry() {
    clearSession();
    stopAutoSave();

    showMessage(
        'Your session ended. Your draft is saved in this browser. Sign in again to continue.',
        'warning',
        0 // Don't auto-hide
    );

    updateEditorUI();
}

/**
 * Show session expiry warning
 */
function showExpiryWarning(minutesRemaining) {
    const warningDiv = document.getElementById('session-warning');
    if (warningDiv) {
        warningDiv.innerHTML = `
            <p>Your session ends in ${minutesRemaining} minute${minutesRemaining !== 1 ? 's' : ''}. Get a new code to keep editing.</p>
            <p><button type="button" onclick="startOTPAuth()" class="btn">Get a new code</button></p>
        `;
        warningDiv.classList.remove('hidden');
    }
}

/**
 * Clear session data
 */
function clearSession() {
    currentSessionId = null;
    sessionExpiryTime = null;
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_EXPIRY_KEY);
    sessionStorage.removeItem(SESSION_PROJECT_KEY);

    if (expiryCheckTimer) {
        clearInterval(expiryCheckTimer);
        expiryCheckTimer = null;
    }
}

/**
 * Submit profile edits
 */
async function submitProfileEdits(event) {
    event.preventDefault();

    if (!currentSessionId) {
        showError('You are not signed in. Sign in first.');
        startOTPAuth();
        return;
    }

    // Check session not expired
    if (sessionExpiryTime && new Date() > sessionExpiryTime) {
        showError('Your session ended. Sign in again.');
        handleSessionExpiry();
        return;
    }

    const form = document.getElementById('profile-edit-form');
    const formData = new FormData();

    // Add session_id
    formData.append('session_id', currentSessionId);


    // Send only what the lead changed. A field they emptied goes in `clear`: the API
    // reads an empty field as "not sent", so without it a removed address stayed live.
    // (Vision, mission, origin story and highlights are no longer shown on profiles,
    // so the form no longer asks for them; members.json keeps them.)
    let hasChanges = false;
    const cleared = [];
    for (const [field, { value }] of Object.entries(formEdits())) {
        if (value) {
            formData.append(field, value);
        } else {
            cleared.push(field);
        }
        hasChanges = true;
    }
    if (cleared.includes('country')) {
        showError('Country can’t be left empty.');
        return;
    }
    if (cleared.length) {
        formData.append('clear', cleared.join(','));
    }

    // Add logo file if selected
    const logoInput = document.getElementById('edit-logo');
    if (logoInput && logoInput.files && logoInput.files.length > 0) {
        formData.append('logo', logoInput.files[0]);
        hasChanges = true;
    }

    // Add gallery files from newGalleryFiles array (if it exists in the page context)
    if (typeof newGalleryFiles !== 'undefined' && newGalleryFiles.length > 0) {
        newGalleryFiles.forEach(file => {
            formData.append('gallery', file);
        });
        hasChanges = true;
    }

    // Add list of gallery images to keep (from hidden field)
    const keepGalleryInput = document.getElementById('keep-gallery-images');
    if (keepGalleryInput && keepGalleryInput.value) {
        formData.append('keep_gallery_images', keepGalleryInput.value);
    }
    // Removing a photo is a change too (the form used to count as changed whenever it was filled)
    if (typeof galleryToKeep !== 'undefined' && typeof currentGalleryImages !== 'undefined'
        && galleryToKeep.length !== currentGalleryImages.length) {
        hasChanges = true;
    }

    // Validate gallery count (kept + new must be <= 12)
    if (typeof galleryToKeep !== 'undefined' && typeof newGalleryFiles !== 'undefined') {
        const totalGalleryCount = galleryToKeep.length + newGalleryFiles.length;
        if (totalGalleryCount > 12) {
            showError(`Too many gallery images: you have ${totalGalleryCount} and the limit is 12. Remove ${totalGalleryCount - 12} more.`);
            return;
        }
    }

    if (!hasChanges) {
        showError('There are no changes to submit.');
        return;
    }

    const submitBtn = document.getElementById('submit-edits-btn');
    const originalText = submitBtn.textContent;
    const progressContainer = document.getElementById('upload-progress-container');
    const progressBar = document.getElementById('upload-progress-bar');
    const progressPercent = document.getElementById('upload-progress-percent');
    const statusText = document.getElementById('upload-status-text');

    submitBtn.disabled = true;
    submitBtn.textContent = 'Preparing…';

    try {
        // Show progress container
        if (progressContainer) progressContainer.classList.remove('hidden');

        // Use XMLHttpRequest for upload progress tracking
        const data = await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();

            // Track upload progress
            xhr.upload.addEventListener('progress', (e) => {
                if (e.lengthComputable) {
                    const percentComplete = Math.round((e.loaded / e.total) * 100);
                    if (statusText) {
                        if (percentComplete < 100) {
                            statusText.textContent = `Submitting changes ${percentComplete}%`;
                            statusText.classList.remove('pulse');
                        } else {
                            statusText.textContent = 'Creating the pull request… this can take a minute.';
                            statusText.classList.add('pulse');
                        }
                    }
                    if (submitBtn) {
                        if (percentComplete < 100) {
                            submitBtn.textContent = `Uploading ${percentComplete}%`;
                        } else {
                            submitBtn.textContent = 'Please wait…';
                        }
                    }
                }
            });

            // Handle completion
            xhr.addEventListener('load', () => {
                if (xhr.status >= 200 && xhr.status < 300) {
                    try {
                        const responseData = JSON.parse(xhr.responseText);
                        resolve(responseData);
                    } catch (e) {
                        reject(new Error('Invalid response from server'));
                    }
                } else {
                    try {
                        const error = JSON.parse(xhr.responseText);
                        let errorMsg = typeof error.detail === 'object'
                            ? JSON.stringify(error.detail)
                            : (error.detail || 'Failed to submit changes');

                        // Add status code info for auth errors
                        if (xhr.status === 401) {
                            errorMsg = 'Invalid or unverified session';
                        }

                        reject(new Error(errorMsg));
                    } catch (e) {
                        // If can't parse response, use status code
                        if (xhr.status === 401) {
                            reject(new Error('Unauthorized - session expired'));
                        } else {
                            reject(new Error(`Request failed with status ${xhr.status}`));
                        }
                    }
                }
            });

            // Handle errors
            xhr.addEventListener('error', () => {
                reject(new Error('Network error occurred'));
            });

            // Send request
            xhr.open('POST', `${API_BASE}/profiles/${encodeURIComponent(currentProject)}/edit`);
            xhr.send(formData);
        });

        // Success - data is already parsed

        // Success! Clear all form state (draft, previews, files) and session
        clearFormState();
        clearSession();
        stopAutoSave();

        // Get current project ID for back link
        const currentProjectId = new URLSearchParams(window.location.search).get('id');

        // Show success message in the progress indicator area
        if (progressBar) progressBar.style.width = '100%';
        if (progressPercent) progressPercent.textContent = '100%';

        if (statusText) {
            statusText.classList.remove('pulse');
            statusText.innerHTML = `
                <p class="submit-done"><span aria-hidden="true">✅</span> Your changes are submitted for review.</p>
                <ul class="chips">
                    <li><a class="chip" href="${data.pr_url}" target="_blank" rel="noopener">View the pull request<span class="visually-hidden"> (opens in a new tab)</span></a></li>
                    <li><a class="chip" href="profile.html?id=${encodeURIComponent(currentProjectId)}">Back to profile</a></li>
                </ul>
            `;
        }

        // Hide the submit button since form is done (reuse submitBtn from line 503)
        if (submitBtn) submitBtn.style.display = 'none';

    } catch (error) {
        console.error('Submit error:', error);

        // Reset button and progress ONLY on error
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;

        // Hide and reset progress indicator
        if (progressContainer) progressContainer.classList.add('hidden');
        if (statusText) {
            statusText.textContent = '';
            statusText.classList.remove('pulse');
        }

        // If it's an auth error, prompt to re-authenticate
        if (error.message.includes('Invalid or unverified session') || error.message.includes('Unauthorized')) {
            clearSession();
            updateEditorUI();
            showError('Your session ended. Choose "Send code" to sign in again.');
            setTimeout(() => startOTPAuth(), 1500);
        } else {
            showError('Could not submit your changes (' + error.message + '). Try again in a moment.');
        }
    }
    // No finally block - button stays disabled on success until redirect
}

/**
 * Update editor UI based on authentication state
 */
function updateEditorUI() {
    const editSection = document.getElementById('edit-section');
    const telegramVerification = document.getElementById('telegram-verification');
    const claimBtn = document.getElementById('claim-profile-btn');

    if (!editSection) return;

    if (currentSessionId && sessionExpiryTime && new Date() < sessionExpiryTime) {
        // Authenticated - show editor, hide verification
        editSection.classList.remove('hidden');
        if (telegramVerification) telegramVerification.classList.add('hidden');
        startAutoSave();
    } else {
        // Not authenticated - show verification section, hide editor
        editSection.classList.add('hidden');

        if (telegramVerification) {
            telegramVerification.classList.remove('hidden');
            initTelegramVerification();
        }
    }
}

/**
 * Set up the Telegram sign-in. The typed username is checked by the API live
 * against the lead's real Telegram account, not against members.json. Leads'
 * @usernames are public there by decision (CLAUDE.md), so this is a speed bump,
 * not a secret: the code only ever goes to the lead. Here we only need something
 * typed before Send code is allowed.
 */
function initTelegramVerification() {
    const usernameInput = document.getElementById('telegram-username-input');
    const claimBtn = document.getElementById('claim-profile-btn');
    if (!usernameInput || !claimBtn) return;

    claimBtn.disabled = telegramUsernameTyped() === '';
    // updateEditorUI runs more than once on load: listeners must go on only once, or one
    // Enter sends two codes (and only the second one works)
    if (usernameInput.dataset.wired) return;
    usernameInput.dataset.wired = '1';
    claimBtn.onclick = startOTPAuth;

    usernameInput.addEventListener('input', () => {
        claimBtn.disabled = telegramUsernameTyped() === '';
        usernameInput.removeAttribute('aria-invalid');
        const feedback = document.getElementById('telegram-verify-feedback');
        if (feedback) feedback.textContent = '';
    });
    usernameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !claimBtn.disabled) startOTPAuth();
    });
}

/** What was typed in the username box, without the @ or spaces */
function telegramUsernameTyped() {
    const input = document.getElementById('telegram-username-input');
    return input ? input.value.trim().replace(/^@+/, '') : '';
}

/**
 * Show OTP input modal
 *
 * A modal dialog: the page behind it is made inert, Tab stays inside it,
 * Escape closes it like Cancel, and focus goes back to whatever opened it.
 */
let otpModalReturnFocus = null;

function otpModalBackground(modal) {
    return Array.from(document.body.children).filter(el => el !== modal && el.tagName !== 'SCRIPT');
}

function otpModalKeydown(event) {
    const modal = document.getElementById('otp-modal');
    if (!modal || modal.classList.contains('hidden')) return;

    if (event.key === 'Escape') {
        event.preventDefault();
        hideOTPModal();
        return;
    }

    // Keep Tab inside the dialog (fallback for browsers without `inert`)
    if (event.key === 'Tab') {
        const focusable = Array.from(modal.querySelectorAll(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter(el => el.offsetParent !== null);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }
}

function showOTPModal() {
    const modal = document.getElementById('otp-modal');
    if (modal) {
        otpModalReturnFocus = document.activeElement;
        modal.classList.remove('hidden');
        otpModalBackground(modal).forEach(el => el.setAttribute('inert', ''));
        document.addEventListener('keydown', otpModalKeydown);
        // Focus on OTP input
        const otpInput = document.getElementById('otp-input');
        if (otpInput) {
            otpInput.value = '';
            otpInput.focus();
        }
    }
}

/**
 * Hide OTP modal
 */
function hideOTPModal() {
    const modal = document.getElementById('otp-modal');
    if (modal) {
        modal.classList.add('hidden');
        otpModalBackground(modal).forEach(el => el.removeAttribute('inert'));
        document.removeEventListener('keydown', otpModalKeydown);
        // Back to where the person was, if that control is still on the page
        if (otpModalReturnFocus && document.contains(otpModalReturnFocus) && typeof otpModalReturnFocus.focus === 'function') {
            otpModalReturnFocus.focus();
        }
        otpModalReturnFocus = null;
    }
}

/**
 * Handle OTP form submission
 */
function handleOTPSubmit(event) {
    event.preventDefault();
    const otpInput = document.getElementById('otp-input');
    if (otpInput && otpInput.value) {
        verifyOTP(otpInput.value.trim());
    }
}

/**
 * Show save indicator
 */
function showSaveIndicator() {
    const indicator = document.getElementById('save-indicator');
    if (indicator) {
        const now = new Date();
        indicator.textContent = `Draft saved in this browser at ${now.toLocaleTimeString('en-GB', { timeZone: 'UTC' })} UTC. It saves every 30 seconds.`;
        indicator.classList.remove('hidden');
    }
}

/**
 * Show message to user
 */
function showMessage(message, type = 'info', duration = 5000) {
    const messageDiv = document.getElementById('editor-message');
    if (!messageDiv) return;

    // Clear any pending message timeout to prevent flash
    if (messageTimeout) {
        clearTimeout(messageTimeout);
        messageTimeout = null;
    }

    messageDiv.innerHTML = message;
    messageDiv.className = `callout message message-${type}`;
    messageDiv.classList.remove('hidden');

    if (duration > 0) {
        messageTimeout = setTimeout(() => {
            messageDiv.classList.add('hidden');
            messageTimeout = null;
        }, duration);
    }
}

/**
 * Show error message
 */
function showError(message) {
    showMessage(message, 'error', 8000);
}

/**
 * Clean up on page unload
 */
window.addEventListener('beforeunload', () => {
    if (currentSessionId) {
        saveDraft(); // Final save before leaving
    }
    stopAutoSave();
});
