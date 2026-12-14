export function setupModals({ syncEngine, announce }) {
  let emailAuthMode = "signin";
  let pendingResetCourse = null; // null => reset all courses; course obj => reset that course only

  const emailAuthModal = document.getElementById("email-auth-modal");
  const emailAuthTitle = document.getElementById("email-auth-title");
  const emailAuthCloseBtn = document.getElementById("email-auth-close-btn");
  const authTabSignIn = document.getElementById("auth-tab-signin");
  const authTabRegister = document.getElementById("auth-tab-register");
  const emailAuthModeText = document.getElementById("email-auth-mode-text");
  const emailSwitchToCloudBtn = document.getElementById("email-switch-to-cloud-btn");
  const emailAuthForm = document.getElementById("email-auth-form");
  const emailAuthError = document.getElementById("email-auth-error");
  const authNameGroup = document.getElementById("auth-name-group");
  const authNameInput = document.getElementById("auth-name-input");
  const authEmailInput = document.getElementById("auth-email-input");
  const authPasswordInput = document.getElementById("auth-password-input");
  const authTogglePasswordBtn = document.getElementById("auth-toggle-password-btn");
  const authConfirmGroup = document.getElementById("auth-confirm-group");
  const authConfirmInput = document.getElementById("auth-confirm-input");
  const emailModeToggleLink = document.getElementById("email-mode-toggle-link");
  const emailSubmitBtn = document.getElementById("email-submit-btn");

  const cloudConfigModal = document.getElementById("cloud-config-modal");
  const cloudConfigCloseBtn = document.getElementById("cloud-config-close-btn");
  const cloudConfigNotice = document.getElementById("cloud-config-notice");
  const cloudConfigError = document.getElementById("cloud-config-error");
  const cloudConfigForm = document.getElementById("cloud-config-form");
  const firebaseConfigInput = document.getElementById("firebase-config-input");
  const cloudUseLocalBtn = document.getElementById("cloud-use-local-btn");
  const cloudDisconnectBtn = document.getElementById("cloud-disconnect-btn");
  const cloudConnectBtn = document.getElementById("cloud-connect-btn");

  const resetModal = document.getElementById("reset-modal");
  const resetModalTitle = document.getElementById("reset-modal-title");
  const resetModalDesc = document.getElementById("reset-modal-desc");
  const cancelResetBtn = document.getElementById("cancel-reset-btn");
  const confirmResetBtn = document.getElementById("confirm-reset-btn");

  function setEmailAuthMode(mode) {
    emailAuthMode = mode === "register" ? "register" : "signin";
    emailAuthError.classList.add("hidden");

    const isReg = emailAuthMode === "register";
    emailAuthTitle.textContent = isReg ? "Create Your Account" : "Sign In to Your Account";
    emailSubmitBtn.textContent = isReg ? "Create Account" : "Sign In";
    emailModeToggleLink.textContent = isReg ? "Already have an account? Sign in" : "Need an account? Create one";

    authNameGroup.classList.toggle("hidden", !isReg);
    authConfirmGroup.classList.toggle("hidden", !isReg);
    authConfirmInput.required = isReg;
    authPasswordInput.setAttribute("autocomplete", isReg ? "new-password" : "current-password");

    authTabSignIn.setAttribute("aria-selected", String(!isReg));
    authTabRegister.setAttribute("aria-selected", String(isReg));
    if (!isReg) {
      authTabSignIn.className = "py-1.5 rounded-lg text-xs font-semibold bg-pine-800 text-white transition-colors";
      authTabRegister.className = "py-1.5 rounded-lg text-xs font-semibold text-[#3B4440] hover:text-pine-950 hover:bg-white/80 transition-colors";
    } else {
      authTabRegister.className = "py-1.5 rounded-lg text-xs font-semibold bg-pine-800 text-white transition-colors";
      authTabSignIn.className = "py-1.5 rounded-lg text-xs font-semibold text-[#3B4440] hover:text-pine-950 hover:bg-white/80 transition-colors";
    }

    if (syncEngine.isFirebaseReady()) {
      emailAuthModeText.innerHTML = "<strong>Firebase Cloud Account:</strong> Syncs progress across desktop and mobile devices.";
      emailSwitchToCloudBtn.textContent = "Cloud Settings";
    } else if (syncEngine.isSqliteAvailable()) {
      emailAuthModeText.innerHTML = "<strong>SQLite Database Account:</strong> Persists in <code>data/powerbi_tracker.db</code> and merges guest progress.";
      emailSwitchToCloudBtn.textContent = "Cloud Setup";
    } else {
      emailAuthModeText.innerHTML = "<strong>Local Account:</strong> Works immediately in this browser and merges guest progress.";
      emailSwitchToCloudBtn.textContent = "Cloud Setup";
    }
  }

  function openEmailAuthModal(mode = "signin") {
    setEmailAuthMode(mode);
    emailAuthForm.reset();
    authPasswordInput.type = "password";
    authTogglePasswordBtn.textContent = "Show";
    emailAuthModal.classList.remove("hidden");
    (mode === "register" ? authNameInput : authEmailInput).focus();
  }

  function openCloudConfigModal(noticeMessage = "") {
    cloudConfigError.classList.add("hidden");
    if (noticeMessage) {
      cloudConfigNotice.textContent = noticeMessage;
      cloudConfigNotice.classList.remove("hidden");
    } else {
      cloudConfigNotice.classList.add("hidden");
    }
    const stored = syncEngine.getStoredFirebaseConfig();
    firebaseConfigInput.value = stored ? JSON.stringify(stored, null, 2) : "";
    cloudDisconnectBtn.classList.toggle("hidden", syncEngine.getFirebaseConfigSource() !== "stored");
    cloudConfigModal.classList.remove("hidden");
    firebaseConfigInput.focus();
  }

  function openResetModal(course = null) {
    pendingResetCourse = course;
    if (course) {
      resetModalTitle.textContent = `Reset "${course.shortTitle || course.title}" Progress?`;
      resetModalDesc.innerHTML = `This will uncheck all completed units for <strong class="text-pine-950">${course.title}</strong> only. Your progress in all other courses will remain untouched.`;
      confirmResetBtn.textContent = "Yes, Reset This Course";
    } else {
      resetModalTitle.textContent = "Reset All Curriculum Progress?";
      resetModalDesc.innerHTML = `This will uncheck <strong class="text-pine-950">every completed unit across all courses</strong> in your active account / database storage.`;
      confirmResetBtn.textContent = "Yes, Reset Everything";
    }
    resetModal.classList.remove("hidden");
    cancelResetBtn.focus();
  }

  function closeAllModals() {
    resetModal.classList.add("hidden");
    emailAuthModal.classList.add("hidden");
    cloudConfigModal.classList.add("hidden");
  }

  // Event wiring
  emailAuthCloseBtn.addEventListener("click", () => emailAuthModal.classList.add("hidden"));
  authTabSignIn.addEventListener("click", () => setEmailAuthMode("signin"));
  authTabRegister.addEventListener("click", () => setEmailAuthMode("register"));
  emailModeToggleLink.addEventListener("click", () => setEmailAuthMode(emailAuthMode === "signin" ? "register" : "signin"));
  authTogglePasswordBtn.addEventListener("click", () => {
    const showing = authPasswordInput.type === "text";
    authPasswordInput.type = showing ? "password" : "text";
    authTogglePasswordBtn.textContent = showing ? "Show" : "Hide";
  });
  emailSwitchToCloudBtn.addEventListener("click", () => {
    emailAuthModal.classList.add("hidden");
    openCloudConfigModal();
  });

  emailAuthForm.addEventListener("submit", async e => {
    e.preventDefault();
    emailAuthError.classList.add("hidden");

    const email = authEmailInput.value.trim();
    const password = authPasswordInput.value;
    const displayName = authNameInput.value.trim();

    if (!email || !email.includes("@")) {
      emailAuthError.textContent = "Please enter a valid email address.";
      emailAuthError.classList.remove("hidden");
      return;
    }
    if (password.length < 6) {
      emailAuthError.textContent = "Password must be at least 6 characters long.";
      emailAuthError.classList.remove("hidden");
      return;
    }
    if (emailAuthMode === "register" && password !== authConfirmInput.value) {
      emailAuthError.textContent = "Passwords do not match. Please re-enter them.";
      emailAuthError.classList.remove("hidden");
      return;
    }

    emailSubmitBtn.disabled = true;
    const prevBtnText = emailSubmitBtn.textContent;
    emailSubmitBtn.textContent = emailAuthMode === "register" ? "Creating..." : "Signing in...";

    try {
      await syncEngine.submitEmailAuth({ mode: emailAuthMode, email, password, displayName });
      emailAuthModal.classList.add("hidden");
      emailAuthForm.reset();
    } catch (err) {
      emailAuthError.textContent = syncEngine.formatAuthError(err);
      emailAuthError.classList.remove("hidden");
    } finally {
      emailSubmitBtn.disabled = false;
      emailSubmitBtn.textContent = prevBtnText;
    }
  });

  cloudConfigCloseBtn.addEventListener("click", () => cloudConfigModal.classList.add("hidden"));
  cloudUseLocalBtn.addEventListener("click", () => {
    cloudConfigModal.classList.add("hidden");
    openEmailAuthModal("register");
  });

  cloudConfigForm.addEventListener("submit", async e => {
    e.preventDefault();
    cloudConfigError.classList.add("hidden");
    cloudConnectBtn.disabled = true;
    cloudConnectBtn.textContent = "Connecting...";
    try {
      await syncEngine.connectStoredFirebaseConfig(firebaseConfigInput.value);
      cloudConfigModal.classList.add("hidden");
    } catch (err) {
      cloudConfigError.textContent = err.message;
      cloudConfigError.classList.remove("hidden");
    } finally {
      cloudConnectBtn.disabled = false;
      cloudConnectBtn.textContent = "Connect & Save";
    }
  });

  cloudDisconnectBtn.addEventListener("click", async () => {
    await syncEngine.disconnectStoredFirebaseConfig();
    cloudConfigModal.classList.add("hidden");
  });

  cancelResetBtn.addEventListener("click", () => resetModal.classList.add("hidden"));
  confirmResetBtn.addEventListener("click", async () => {
    const targetCourseId = pendingResetCourse ? pendingResetCourse.id : null;
    resetModal.classList.add("hidden");
    await syncEngine.resetProgress(targetCourseId);
  });

  // Backdrop click & Escape key close
  [emailAuthModal, cloudConfigModal, resetModal].forEach(modal => {
    modal.addEventListener("click", e => {
      if (e.target === modal) modal.classList.add("hidden");
    });
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      closeAllModals();
      announce?.("Closed dialog.");
    }
  });

  return {
    openEmailAuthModal,
    openCloudConfigModal,
    openResetModal,
    closeAllModals
  };
}
