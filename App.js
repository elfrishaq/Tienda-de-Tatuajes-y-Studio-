document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.artist-avatar img').forEach(image => {
    image.addEventListener('error', () => image.remove(), { once: true });
  });
  // En producción, asigna window.TATTOO_API_URL si la API vive en otro dominio.
  const host = window.location.hostname;
  const localHost = !host || ['localhost', '127.0.0.1'].includes(host) || /^192\.168\./.test(host);
  const API_BASE_URL = window.TATTOO_API_URL || (localHost
    ? `http://${host || 'localhost'}:5000`
    : window.location.origin);
  const STORE_WHATSAPP = '18290000000';
  const AUTH_STORAGE_KEY = 'inkhouse-session';
  let authToken = '';
  let currentUser = null;
  let pendingAppointment = false;
  let authMode = 'login';
  let resetToken = new URLSearchParams(window.location.search).get('resetToken') || '';
  try {
    authToken = sessionStorage.getItem(AUTH_STORAGE_KEY) || '';
    currentUser = JSON.parse(sessionStorage.getItem('inkhouse-user') || 'null');
  } catch { authToken = ''; currentUser = null; }

  const authOverlay = document.getElementById('auth-overlay');
  const authMessage = document.getElementById('auth-message');
  const loginForm = document.getElementById('login-form');
  const signupForm = document.getElementById('signup-form');
  const forgotPasswordForm = document.getElementById('forgot-password-form');
  const resetPasswordForm = document.getElementById('reset-password-form');
  const forgotPasswordOpen = document.getElementById('forgot-password-open');
  const forgotPasswordEmail = document.getElementById('forgot-password-email');
  const signupRole = document.getElementById('signup-role');
  const signupArtistCodeGroup = document.getElementById('signup-artist-code-group');
  const signupArtistCode = document.getElementById('signup-artist-code');
  const authSession = document.getElementById('auth-session');
  const authForms = document.getElementById('auth-forms');
  const authSessionCopy = document.getElementById('auth-session-copy');
  const artistApprovalForm = document.getElementById('artist-approval-form');
  const artistApprovalMessage = document.getElementById('artist-approval-message');
  const clientAccountActions = document.getElementById('client-account-actions');
  const artistAccountActions = document.getElementById('artist-account-actions');
  const clientAppointmentsPanel = document.getElementById('client-appointments-panel');
  const clientAppointmentsList = document.getElementById('client-appointments-list');
  const clientAppointmentsMessage = document.getElementById('client-appointments-message');

  const setAuthMode = mode => {
    authMode = mode;
    if (loginForm) loginForm.hidden = mode !== 'login';
    if (signupForm) signupForm.hidden = mode !== 'signup';
    if (forgotPasswordForm) forgotPasswordForm.hidden = mode !== 'forgot';
    if (resetPasswordForm) resetPasswordForm.hidden = mode !== 'reset';
    if (forgotPasswordOpen) forgotPasswordOpen.hidden = mode !== 'login';
    const switchButton = document.getElementById('auth-switch');
    if (switchButton) switchButton.hidden = mode === 'forgot' || mode === 'reset';
    if (switchButton) switchButton.innerHTML = mode === 'login'
      ? '¿No tienes cuenta? <strong>Crear una</strong>'
      : '¿Ya tienes cuenta? <strong>Iniciar sesión</strong>';
    if (authMessage) { authMessage.textContent = ''; authMessage.classList.remove('auth-message-error'); }
  };

  const syncSignupRole = () => {
    const needsCode = signupRole?.value === 'tatuador';
    if (signupArtistCodeGroup) signupArtistCodeGroup.hidden = !needsCode;
    if (signupArtistCode) {
      signupArtistCode.required = Boolean(needsCode);
      if (!needsCode) signupArtistCode.value = '';
    }
  };
  signupRole?.addEventListener('change', syncSignupRole);
  syncSignupRole();

  if (resetToken) {
    authToken = '';
    currentUser = null;
    try { sessionStorage.removeItem(AUTH_STORAGE_KEY); sessionStorage.removeItem('inkhouse-user'); } catch { /* El enlace puede usarse aunque el almacenamiento esté bloqueado. */ }
    if (authOverlay) authOverlay.hidden = false;
    if (authSession) authSession.hidden = true;
    if (authForms) authForms.hidden = false;
    document.body.classList.add('auth-open');
    setAuthMode('reset');
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  }

  const refreshAuthView = () => {
    const signedIn = Boolean(authToken && currentUser);
    if (authForms) authForms.hidden = signedIn;
    if (authSession) authSession.hidden = !signedIn;
    if (clientAccountActions) clientAccountActions.hidden = !signedIn || currentUser.role !== 'cliente';
    if (artistAccountActions) artistAccountActions.hidden = !signedIn || currentUser.role !== 'tatuador' || currentUser.artistApproved !== true;
    if (artistApprovalForm) artistApprovalForm.hidden = !signedIn || currentUser.role !== 'tatuador' || currentUser.artistApproved === true;
    if (clientAppointmentsPanel) clientAppointmentsPanel.hidden = true;
    if (authSessionCopy && currentUser) {
      const roleLabel = currentUser.role === 'tatuador' ? 'tatuador/a' : 'cliente';
      authSessionCopy.textContent = currentUser.role === 'tatuador' && currentUser.artistApproved !== true
        ? `La cuenta de tatuador/a de ${currentUser.name} necesita un código de autorización.`
        : `Sesión iniciada como ${roleLabel}: ${currentUser.name}.`;
    }
  };

  const openAuth = () => {
    if (!authOverlay) return;
    refreshAuthView();
    if (!authToken) setAuthMode('login');
    authOverlay.hidden = false;
    document.body.classList.add('auth-open');
  };

  const closeAuth = () => {
    if (authOverlay) authOverlay.hidden = true;
    document.body.classList.remove('auth-open');
  };

  const fillBookingFromAccount = account => {
    const name = document.getElementById('name');
    const contact = document.getElementById('email');
    if (name && !name.value) name.value = account.name || '';
    if (contact && !contact.value) contact.value = account.phone || account.email || '';
    const style = document.getElementById('style');
    const styleValues = { Blackwork: 'blackwork', Realismo: 'realismo', Tradicional: 'tradicional', 'Fine line': 'fineline' };
    if (style && account.style && styleValues[account.style]) style.value = styleValues[account.style];
  };

  const finishAuth = result => {
    authToken = result.token;
    currentUser = result.user;
    try {
      sessionStorage.setItem(AUTH_STORAGE_KEY, authToken);
      sessionStorage.setItem('inkhouse-user', JSON.stringify(currentUser));
    } catch { /* La sesión seguirá activa en esta página. */ }
    refreshAuthView();

    if (pendingAppointment) {
      if (currentUser.role !== 'cliente') {
        pendingAppointment = false;
        if (authMessage) {
          authMessage.textContent = 'Las citas se solicitan con una cuenta de cliente. Puedes crear o usar una cuenta de cliente.';
          authMessage.classList.add('auth-message-error');
        }
        return;
      }
      pendingAppointment = false;
      fillBookingFromAccount(currentUser);
      closeAuth();
      document.getElementById('citas')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  };

  document.getElementById('open-auth')?.addEventListener('click', openAuth);
  document.getElementById('open-auth-nav')?.addEventListener('click', event => { event.preventDefault(); openAuth(); });
  document.getElementById('auth-close')?.addEventListener('click', closeAuth);
  document.getElementById('auth-session-close')?.addEventListener('click', closeAuth);
  document.getElementById('client-account-booking')?.addEventListener('click', () => {
    fillBookingFromAccount(currentUser || {});
    closeAuth();
    document.getElementById('citas')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  document.getElementById('client-account-store')?.addEventListener('click', closeAuth);
  document.getElementById('artist-account-store')?.addEventListener('click', closeAuth);
  document.getElementById('client-appointments-back')?.addEventListener('click', () => {
    if (clientAppointmentsPanel) clientAppointmentsPanel.hidden = true;
  });
  async function loadClientAppointments() {
    if (!clientAppointmentsPanel || !clientAppointmentsList || !clientAppointmentsMessage) return;
    clientAppointmentsPanel.hidden = false;
    clientAppointmentsList.replaceChildren();
    clientAppointmentsMessage.textContent = 'Cargando tus solicitudes…';
    try {
      const response = await fetch(`${API_BASE_URL}/api/mis-citas`, { headers: { Authorization: `Bearer ${authToken}` } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'No pudimos cargar tus citas.');
      if (!result.length) { clientAppointmentsMessage.textContent = 'Todavía no tienes solicitudes de cita.'; return; }
      clientAppointmentsMessage.textContent = '';
      result.forEach(booking => {
        const item = document.createElement('li');
        const title = document.createElement('strong');
        title.textContent = `${booking.style || 'Tatuaje'} · ${booking.size || 'Tamaño por confirmar'}`;
        const meta = document.createElement('span');
        const date = booking.preferredDate ? new Date(`${String(booking.preferredDate).slice(0, 10)}T12:00:00`).toLocaleDateString('es-DO') : 'Fecha por coordinar';
        const schedule = [booking.preferredTime, booking.durationHours ? `${booking.durationHours} h estimadas` : ''].filter(Boolean).join(' · ');
        const deposit = booking.depositAmount ? `Anticipo RD$${Number(booking.depositAmount).toLocaleString('es-DO')} · ${booking.depositStatus === 'Pagado' ? 'recibido' : `pendiente · método: ${booking.depositMethod || 'por coordinar'}`}` : '';
        meta.textContent = [date, schedule, deposit, booking.status || 'Pendiente'].filter(Boolean).join(' · ');
        item.append(title, meta);
        if (booking.rescheduleStatus === 'Pendiente' && booking.proposedDate) {
          const proposal = document.createElement('div'); proposal.className = 'appointment-proposal';
          const proposedDate = new Date(`${String(booking.proposedDate).slice(0, 10)}T12:00:00`).toLocaleDateString('es-DO');
          const proposed = document.createElement('strong');
          proposed.textContent = `Nueva propuesta: ${proposedDate} · ${booking.proposedTime || 'hora por coordinar'} · ${booking.proposedDurationHours || 1} h`;
          proposal.append(proposed);
          if (booking.rescheduleNote) { const note = document.createElement('p'); note.textContent = booking.rescheduleNote; proposal.append(note); }
          const actions = document.createElement('div'); actions.className = 'appointment-proposal-actions';
          for (const [label, accept] of [['Aceptar horario', true], ['Rechazar propuesta', false]]) {
            const action = document.createElement('button'); action.type = 'button'; action.className = 'account-secondary'; action.textContent = label;
            action.addEventListener('click', async () => {
              action.disabled = true; clientAppointmentsMessage.textContent = accept ? 'Guardando el nuevo horario…' : 'Rechazando la propuesta…';
              try {
                const response = await fetch(`${API_BASE_URL}/api/mis-citas/${encodeURIComponent(booking._id)}/${accept ? 'aceptar-horario' : 'rechazar-horario'}`, { method:'PUT', headers:{ Authorization:`Bearer ${authToken}` } });
                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result.error || 'No pudimos actualizar la cita.');
                await loadClientAppointments(); clientAppointmentsMessage.textContent = result.message;
              } catch (error) { clientAppointmentsMessage.textContent = error.message; action.disabled = false; }
            });
            actions.append(action);
          }
          proposal.append(actions); item.append(proposal);
        } else if (booking.rescheduleStatus === 'Rechazada') {
          const declined = document.createElement('span'); declined.textContent = 'Rechazaste la última propuesta; el horario original sigue vigente.'; item.append(declined);
        }
        if (['Pendiente', 'Confirmada'].includes(booking.status)) {
          const cancelButton = document.createElement('button');
          cancelButton.type = 'button';
          cancelButton.className = 'account-secondary appointment-cancel';
          cancelButton.textContent = 'Cancelar solicitud';
          cancelButton.addEventListener('click', async () => {
            if (!window.confirm('¿Quieres cancelar esta solicitud de cita?')) return;
            cancelButton.disabled = true;
            clientAppointmentsMessage.textContent = 'Cancelando la solicitud…';
            try {
              const cancelResponse = await fetch(`${API_BASE_URL}/api/mis-citas/${encodeURIComponent(booking._id)}/cancelar`, {
                method: 'PUT', headers: { Authorization: `Bearer ${authToken}` }
              });
              const cancelResult = await cancelResponse.json().catch(() => ({}));
              if (!cancelResponse.ok) throw new Error(cancelResult.error || 'No pudimos cancelar la cita.');
              await loadClientAppointments();
              clientAppointmentsMessage.textContent = cancelResult.message;
            } catch (error) {
              clientAppointmentsMessage.textContent = error.message || 'No pudimos conectar con el estudio.';
              cancelButton.disabled = false;
            }
          });
          item.append(cancelButton);
        }
        clientAppointmentsList.append(item);
      });
    } catch (error) { clientAppointmentsMessage.textContent = error.message || 'No pudimos conectar con el estudio.'; }
  }
  document.getElementById('client-account-appointments')?.addEventListener('click', loadClientAppointments);
  authOverlay?.addEventListener('click', event => { if (event.target === authOverlay) closeAuth(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && authOverlay && !authOverlay.hidden) closeAuth(); });
  document.getElementById('auth-switch')?.addEventListener('click', () => setAuthMode(authMode === 'login' ? 'signup' : 'login'));
  forgotPasswordOpen?.addEventListener('click', () => {
    if (forgotPasswordEmail) forgotPasswordEmail.value = document.getElementById('login-email')?.value || '';
    setAuthMode('forgot');
  });
  document.getElementById('forgot-password-back')?.addEventListener('click', () => setAuthMode('login'));
  document.getElementById('reset-password-back')?.addEventListener('click', () => {
    resetToken = '';
    setAuthMode('login');
  });
  document.getElementById('auth-logout')?.addEventListener('click', () => {
    authToken = '';
    currentUser = null;
    pendingAppointment = false;
    try { sessionStorage.removeItem(AUTH_STORAGE_KEY); sessionStorage.removeItem('inkhouse-user'); } catch { /* Sin almacenamiento local. */ }
    refreshAuthView();
    setAuthMode('login');
    if (authMessage) authMessage.textContent = 'Sesión cerrada.';
  });

  artistApprovalForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = artistApprovalForm.querySelector('[type="submit"]');
    const formData = new FormData(artistApprovalForm);
    submit.disabled = true;
    if (artistApprovalMessage) { artistApprovalMessage.classList.remove('error'); artistApprovalMessage.textContent = 'Verificando código…'; }
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/approve-artist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ artistCode: formData.get('artistCode') })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'No se pudo autorizar la cuenta.');
      currentUser = result.user;
      try { sessionStorage.setItem('inkhouse-user', JSON.stringify(currentUser)); } catch { /* Sesión disponible durante esta pestaña. */ }
      artistApprovalForm.reset();
      refreshAuthView();
      if (authSessionCopy) authSessionCopy.textContent = 'Cuenta autorizada. Ya puedes abrir tu panel de tatuador/a.';
      if (artistApprovalMessage) artistApprovalMessage.textContent = 'Cuenta autorizada. Ya puedes abrir tu panel.';
    } catch (error) {
      if (artistApprovalMessage) { artistApprovalMessage.classList.add('error'); artistApprovalMessage.textContent = error.message; }
    } finally { submit.disabled = false; }
  });

  const submitAuthForm = async (event, endpoint, form) => {
    event.preventDefault();
    const submitButton = form.querySelector('[type="submit"]');
    const formData = new FormData(form);
    const data = Object.fromEntries(formData.entries());
    if (endpoint === 'register') data.consent = formData.has('consent');
    if (authMessage) { authMessage.textContent = 'Procesando…'; authMessage.classList.remove('auth-message-error'); }
    submitButton.disabled = true;
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'No se pudo validar la cuenta.');
      const wasBooking = pendingAppointment;
      finishAuth(result);
      if (!wasBooking && authMessage) authMessage.textContent = 'Acceso correcto.';
    } catch (error) {
      if (authMessage) { authMessage.textContent = error.message || 'No pudimos conectar con el estudio.'; authMessage.classList.add('auth-message-error'); }
    } finally { submitButton.disabled = false; }
  };

  forgotPasswordForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const button = forgotPasswordForm.querySelector('[type="submit"]');
    button.disabled = true;
    if (authMessage) { authMessage.textContent = 'Enviando solicitud…'; authMessage.classList.remove('auth-message-error'); }
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/forgot-password`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: new FormData(forgotPasswordForm).get('email') })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'No pudimos enviar la solicitud.');
      if (authMessage) authMessage.textContent = result.message;
    } catch (error) {
      if (authMessage) { authMessage.textContent = error.message || 'No pudimos conectar con el estudio.'; authMessage.classList.add('auth-message-error'); }
    } finally { button.disabled = false; }
  });

  resetPasswordForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const formData = new FormData(resetPasswordForm);
    const password = formData.get('password');
    const confirmPassword = formData.get('confirmPassword');
    if (password !== confirmPassword) {
      if (authMessage) { authMessage.textContent = 'Las contraseñas no coinciden.'; authMessage.classList.add('auth-message-error'); }
      return;
    }
    const button = resetPasswordForm.querySelector('[type="submit"]');
    button.disabled = true;
    if (authMessage) { authMessage.textContent = 'Guardando contraseña…'; authMessage.classList.remove('auth-message-error'); }
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/reset-password`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, password })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'No pudimos cambiar la contraseña.');
      resetPasswordForm.reset();
      resetToken = '';
      setAuthMode('login');
      if (authMessage) authMessage.textContent = result.message;
    } catch (error) {
      if (authMessage) { authMessage.textContent = error.message || 'No pudimos conectar con el estudio.'; authMessage.classList.add('auth-message-error'); }
    } finally { button.disabled = false; }
  });

  loginForm?.addEventListener('submit', event => submitAuthForm(event, 'login', loginForm));
  signupForm?.addEventListener('submit', event => submitAuthForm(event, 'register', signupForm));
  refreshAuthView();
  if (authToken) {
    fetch(`${API_BASE_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${authToken}` } })
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Sesión vencida')))
      .then(result => { currentUser = result.user; try { sessionStorage.setItem('inkhouse-user', JSON.stringify(currentUser)); } catch {} refreshAuthView(); })
      .catch(() => { authToken = ''; currentUser = null; try { sessionStorage.removeItem(AUTH_STORAGE_KEY); sessionStorage.removeItem('inkhouse-user'); } catch {} refreshAuthView(); });
  }

  const productCards = [...document.querySelectorAll('.product-card')];
  const cartItems = document.getElementById('cart-items');
  const cartCount = document.getElementById('cart-count');
  const navCartCount = document.getElementById('nav-cart-count');
  const cartSubtotal = document.getElementById('cart-subtotal');
  const checkoutButton = document.getElementById('checkout-button');
  const orderForm = document.getElementById('store-order-form');
  const storeMessage = document.getElementById('store-message');
  if (productCards.length && cartItems && cartCount && cartSubtotal && checkoutButton && orderForm) {
    const products = new Map(productCards.map(card => [card.dataset.productId, {
      name: card.dataset.productName,
      price: Number(card.dataset.price)
    }]));
    let cart = {};
    try { cart = JSON.parse(localStorage.getItem('inkhouse-cart') || '{}'); } catch { cart = {}; }
    if (!cart || typeof cart !== 'object' || Array.isArray(cart)) cart = {};
    cart = Object.fromEntries(Object.entries(cart).filter(([id]) => products.has(id))
      .map(([id, quantity]) => [id, Math.max(1, Math.floor(Number(quantity) || 1))]));

    const currency = amount => `RD$ ${new Intl.NumberFormat('es-DO').format(amount)}`;
    const saveCart = () => {
      try { localStorage.setItem('inkhouse-cart', JSON.stringify(cart)); } catch { /* El carrito funciona también sin almacenamiento local. */ }
    };
    const renderCart = () => {
      cartItems.replaceChildren();
      const entries = Object.entries(cart).filter(([id, quantity]) => products.has(id) && quantity > 0);
      cart = Object.fromEntries(entries);
      if (!entries.length) {
        const empty = document.createElement('li');
        empty.className = 'cart-empty';
        empty.textContent = 'Tu carrito está vacío. Añade artículos para empezar.';
        cartItems.append(empty);
      }
      let itemCount = 0;
      let subtotal = 0;
      entries.forEach(([id, quantity]) => {
        const product = products.get(id);
        itemCount += quantity;
        subtotal += product.price * quantity;
        const item = document.createElement('li');
        item.className = 'cart-line';
        const info = document.createElement('div');
        info.className = 'cart-line-info';
        const name = document.createElement('strong');
        name.textContent = product.name;
        const price = document.createElement('span');
        price.textContent = currency(product.price * quantity);
        info.append(name, price);
        const controls = document.createElement('div');
        controls.className = 'quantity-controls';
        [['−', 'decrease', 'Reducir cantidad'], [String(quantity), 'quantity', `Cantidad: ${quantity}`], ['＋', 'increase', 'Aumentar cantidad'], ['×', 'remove', 'Quitar artículo']].forEach(([label, action, aria]) => {
          const control = document.createElement('button');
          control.type = 'button';
          control.textContent = label;
          control.dataset.cartAction = action;
          control.dataset.productId = id;
          control.setAttribute('aria-label', aria);
          if (action === 'quantity') control.disabled = true;
          controls.append(control);
        });
        item.append(info, controls);
        cartItems.append(item);
      });
      cartCount.textContent = String(itemCount);
      if (navCartCount) navCartCount.textContent = String(itemCount);
      cartSubtotal.textContent = currency(subtotal);
      checkoutButton.disabled = itemCount === 0;
      saveCart();
    };

    document.querySelectorAll('.add-to-cart').forEach(button => button.addEventListener('click', () => {
      const id = button.closest('.product-card').dataset.productId;
      cart[id] = (cart[id] || 0) + 1;
      renderCart();
      button.innerHTML = 'Añadido <span>✓</span>';
      setTimeout(() => { button.innerHTML = 'Añadir al carrito <span>＋</span>'; }, 900);
    }));

    cartItems.addEventListener('click', event => {
      const control = event.target.closest('[data-cart-action]');
      if (!control) return;
      const { cartAction: action, productId: id } = control.dataset;
      if (action === 'increase') cart[id] += 1;
      if (action === 'decrease') cart[id] -= 1;
      if (action === 'remove' || cart[id] <= 0) delete cart[id];
      renderCart();
    });

    orderForm.addEventListener('submit', event => {
      event.preventDefault();
      if (!Object.keys(cart).length) return;
      const customer = new FormData(orderForm);
      const orderLines = Object.entries(cart).map(([id, quantity]) => {
        const product = products.get(id);
        return `• ${product.name} × ${quantity} — ${currency(product.price * quantity)}`;
      });
      const subtotal = Object.entries(cart).reduce((sum, [id, quantity]) => sum + products.get(id).price * quantity, 0);
      const text = [
        'Hola, quiero hacer un pedido en Ink House:',
        ...orderLines,
        `Subtotal estimado: ${currency(subtotal)}`,
        `Nombre: ${customer.get('name')}`,
        `Teléfono: ${customer.get('phone')}`,
        `Método de pago preferido: ${customer.get('storePaymentMethod')}`,
        'Por favor, confirmen disponibilidad, costo de envío y los datos para completar el pago.'
      ].join('\n');
      if (!STORE_WHATSAPP) {
        storeMessage.textContent = 'Configura el WhatsApp comercial de la tienda en App.js para enviar pedidos.';
        return;
      }
      window.location.href = `https://wa.me/${STORE_WHATSAPP}?text=${encodeURIComponent(text)}`;
    });
    renderCart();
  }
  const menuButton = document.getElementById('mobile-menu');
  const nav = document.getElementById('nav-menu');
  if (menuButton && nav) {
    menuButton.addEventListener('click', () => {
      const open = menuButton.getAttribute('aria-expanded') !== 'true';
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
      nav.classList.toggle('active', open);
    });
    nav.querySelectorAll('a').forEach(a => a.addEventListener('click', () => {
      nav.classList.remove('active'); menuButton.setAttribute('aria-expanded', 'false');
      menuButton.setAttribute('aria-label', 'Abrir menú');
    }));
  }

  const filters = document.querySelectorAll('.filter-btn');
  const works = document.querySelectorAll('.gallery-item');
  filters.forEach(button => button.addEventListener('click', () => {
    filters.forEach(item => {
      const active = item === button;
      item.classList.toggle('active', active);
      item.setAttribute('aria-pressed', String(active));
    });
    works.forEach(item => item.classList.toggle('is-hidden',
      button.dataset.filter !== 'all' && item.dataset.category !== button.dataset.filter));
  }));

  const reveal = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); }
    }), { threshold: .12, rootMargin: '0px 0px -35px 0px' });
    reveal.forEach(item => observer.observe(item));
  } else reveal.forEach(item => item.classList.add('is-visible'));

  document.querySelectorAll('.artist-toggle').forEach(button => button.addEventListener('click', () => {
    const card = button.closest('.artist-card');
    const open = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(open));
    card.classList.toggle('is-open', open);
  }));

  document.querySelectorAll('.artist-link').forEach(link => link.addEventListener('click', () => {
    const select = document.getElementById('artist');
    if (select) select.value = link.dataset.artist;
  }));

  const clientForm = document.getElementById('client-form');
  const clientMessage = document.getElementById('client-message');
  const clientFlowMessage = document.getElementById('client-flow-message');
  if (clientForm && clientMessage) clientForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = clientForm.querySelector('[type="submit"]');
    const formData = new FormData(clientForm);
    const data = Object.fromEntries(formData.entries());
    data.consent = formData.has('consent');
    clientMessage.classList.remove('error');
    clientMessage.textContent = 'Guardando tu registro…';
    button.disabled = true;
    try {
        const response = await fetch(`${API_BASE_URL}/api/clientes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'No se pudo guardar el registro.');
      clientMessage.textContent = '¡Gracias! El estudio recibió tus datos y se pondrá en contacto contigo.';
      clientForm.reset();
    } catch (error) {
      console.error('No se pudo registrar el cliente:', error);
      clientMessage.classList.add('error');
      clientMessage.textContent = error.message || 'No pudimos conectar con el estudio. Inténtalo de nuevo.';
    } finally { button.disabled = false; }
  });

  const calendar = document.getElementById('mini-calendar');
  const bookingDate = document.getElementById('booking-date');
  if (calendar && bookingDate) {
    const daysContainer = document.getElementById('calendar-days');
    const monthTitle = document.getElementById('calendar-month');
    const selectedLabel = document.getElementById('calendar-selected');
    const continueButton = document.getElementById('calendar-continue');
    const previousButton = document.getElementById('calendar-prev');
    const nextButton = document.getElementById('calendar-next');
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let visibleMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

    const renderCalendar = () => {
      monthTitle.textContent = visibleMonth.toLocaleDateString('es-DO', { month: 'long', year: 'numeric' });
      daysContainer.replaceChildren();
      const year = visibleMonth.getFullYear();
      const month = visibleMonth.getMonth();
      const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      for (let blank = 0; blank < firstWeekday; blank++) {
        const spacer = document.createElement('span');
        spacer.className = 'calendar-spacer';
        spacer.setAttribute('aria-hidden', 'true');
        daysContainer.append(spacer);
      }
      for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(year, month, day);
        const key = dateKey(date);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'calendar-day';
        button.textContent = String(day);
        button.dataset.date = key;
        button.setAttribute('role', 'gridcell');
        button.setAttribute('aria-label', date.toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long' }));
        button.disabled = date < today || date.getDay() === 0;
        if (key === bookingDate.value) {
          button.classList.add('selected');
          button.setAttribute('aria-pressed', 'true');
        } else button.setAttribute('aria-pressed', 'false');
        daysContainer.append(button);
      }
      previousButton.disabled = year === today.getFullYear() && month === today.getMonth();
    };

    const syncSelection = () => {
      if (!bookingDate.value) {
        selectedLabel.textContent = 'Elige un día para tu solicitud.';
        continueButton.hidden = true;
        return;
      }
      const picked = new Date(`${bookingDate.value}T12:00:00`);
      selectedLabel.textContent = `Fecha preferida: ${picked.toLocaleDateString('es-DO', { weekday: 'short', day: 'numeric', month: 'short' })}.`;
      continueButton.hidden = false;
    };

    bookingDate.min = dateKey(today);
    daysContainer.addEventListener('click', event => {
      const dayButton = event.target.closest('[data-date]');
      if (!dayButton || dayButton.disabled) return;
      bookingDate.value = dayButton.dataset.date;
      syncSelection();
      renderCalendar();
      refreshAvailableTimes();
    });
    previousButton.addEventListener('click', () => {
      visibleMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1);
      renderCalendar();
    });
    nextButton.addEventListener('click', () => {
      visibleMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1);
      renderCalendar();
    });
    continueButton.addEventListener('click', () => {
      document.getElementById('citas').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      bookingDate.focus({ preventScroll: true });
    });
    bookingDate.addEventListener('change', () => { syncSelection(); renderCalendar(); refreshAvailableTimes(); });
    renderCalendar();
    syncSelection();
  }

  function renderPublicArtistProfiles(artists) {
    const grid = document.querySelector('.artists-grid');
    if (!grid) return;
    if (!artists.length) {
      if (grid.querySelector('.artist-card')) return;
      grid.replaceChildren();
      const empty = document.createElement('p');
      empty.className = 'artist-empty';
      empty.textContent = 'Próximamente encontrarás aquí los perfiles de nuestros artistas.';
      grid.append(empty);
      return;
    }
    grid.replaceChildren();
    artists.forEach(artist => {
      const card = document.createElement('article');
      card.className = 'artist-card reveal is-visible';
      const avatar = document.createElement('div');
      avatar.className = 'artist-avatar';
      const initials = document.createElement('span');
      initials.setAttribute('aria-hidden', 'true');
      initials.textContent = String(artist.name || 'IH').split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
      if (artist.hasProfileImage || artist.profileImageUrl) {
        const photo = document.createElement('img');
        photo.src = artist.hasProfileImage
          ? `${API_BASE_URL}/api/artistas/${encodeURIComponent(artist._id)}/foto`
          : artist.profileImageUrl;
        photo.alt = `Foto de ${artist.name}`;
        photo.loading = 'lazy';
        photo.referrerPolicy = 'no-referrer';
        photo.addEventListener('error', () => photo.remove(), { once: true });
        avatar.append(photo);
      }
      avatar.append(initials);
      const artistMeta = document.createElement('div');
      artistMeta.className = 'artist-meta';
      const name = document.createElement('h3'); name.textContent = artist.name || 'Artista';
      const available = document.createElement('span'); available.className = 'artist-status';
      const dot = document.createElement('i'); dot.setAttribute('aria-hidden', 'true');
      available.append(dot, document.createTextNode(' Recibe solicitudes'));
      artistMeta.append(name, available);
      const summary = document.createElement('p');
      summary.style.whiteSpace = 'pre-line';
      summary.textContent = [artist.style, artist.bio].filter(Boolean).join('\n') || 'Consulta con el estudio sobre su estilo.';
      const toggle = document.createElement('button');
      toggle.type = 'button'; toggle.className = 'artist-toggle'; toggle.setAttribute('aria-expanded', 'false');
      toggle.append(document.createTextNode('Ver perfil y trabajos '));
      const plus = document.createElement('span'); plus.textContent = '＋'; toggle.append(plus);
      const detail = document.createElement('div'); detail.className = 'artist-detail';
      const detailText = document.createElement('p'); detailText.textContent = artist.bio || artist.style || 'Este artista todavía no agregó una descripción.'; detail.append(detailText);
      if (artist.portfolio?.length) {
        card.classList.add('has-portfolio');
        const portfolio = document.createElement('div'); portfolio.className = 'artist-public-portfolio';
        artist.portfolio.forEach(work => {
          const item = document.createElement('article'); item.className = 'artist-public-work';
          const image = document.createElement('img'); image.src = work.hasImage
            ? `${API_BASE_URL}/api/artistas/${encodeURIComponent(artist._id)}/trabajos/${encodeURIComponent(work._id)}/foto`
            : work.imageUrl; image.alt = work.title || 'Trabajo de tatuaje'; image.loading = 'lazy';
          image.addEventListener('error', () => item.remove(), { once: true });
          const title = document.createElement('strong'); title.textContent = work.title;
          const caption = document.createElement('span'); caption.textContent = [work.style, work.description].filter(Boolean).join(' · ');
          item.append(image, title, caption);
          if (work.verificationStatus === 'Verificado') {
            const verified = document.createElement('small'); verified.className = 'verified-work-badge'; verified.textContent = '✓ Verificado por Ink House';
            item.append(verified);
          }
          if (Number.isFinite(work.price)) { const price = document.createElement('small'); price.textContent = `Desde RD$ ${Number(work.price).toLocaleString('es-DO')}`; item.append(price); }
          portfolio.append(item);
        });
        detail.append(portfolio);
      }
      const link = document.createElement('a'); link.href = '#citas'; link.className = 'artist-link';
      link.dataset.artist = artist.name; link.append(document.createTextNode(`Agendar con ${artist.name} `));
      const arrow = document.createElement('span'); arrow.textContent = '↗'; link.append(arrow);
      toggle.addEventListener('click', () => {
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        toggle.setAttribute('aria-expanded', String(open)); card.classList.toggle('is-open', open);
      });
      link.addEventListener('click', () => {
        if (bookingArtist) {
          bookingArtist.value = artist.name;
          bookingArtist.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
      card.append(avatar, artistMeta, summary, toggle, detail, link);
      grid.append(card);
    });
  }

  const bookingArtist = document.getElementById('artist');
  if (bookingArtist) {
    const recommendedOption = new Option('Recomiéndame alguien', '');
    bookingArtist.replaceChildren(recommendedOption);
    fetch(`${API_BASE_URL}/api/artistas`)
      .then(response => response.ok ? response.json() : Promise.reject(new Error('No se pudieron cargar los artistas.')))
      .then(artists => {
        renderPublicArtistProfiles(artists);
        bookingArtist.replaceChildren(new Option('Recomiéndame alguien', ''));
        artists.forEach(artist => {
          const label = artist.style ? `${artist.name} · ${artist.style}` : artist.name;
          bookingArtist.add(new Option(label, artist.name));
        });
        refreshAvailableTimes();
      })
      .catch(() => { renderPublicArtistProfiles([]); /* Sin conexión, se mantiene la opción de recomendación. */ });
  }

  const bookingTime = document.getElementById('booking-time');
  const durationSelect = document.getElementById('duration-hours');
  const availabilityMessage = document.getElementById('availability-message');
  let availabilityRequest = 0;
  async function refreshAvailableTimes() {
    if (!bookingTime || !durationSelect || !availabilityMessage) return;
    const date = bookingDate?.value;
    const artist = bookingArtist?.value;
    const duration = durationSelect.value;
    const requestId = ++availabilityRequest;
    bookingTime.replaceChildren(new Option('Elige fecha, artista y duración', ''));
    bookingTime.disabled = true;
    if (!date || !artist || !duration) {
      availabilityMessage.textContent = !artist
        ? 'Elige un tatuador para consultar horas. Si prefieres una recomendación, deja la hora sin seleccionar y el estudio coordinará contigo.'
        : 'Selecciona fecha, tatuador y duración para consultar las horas disponibles. El estudio atiende de lunes a sábado, de 8:00 a. m. a 9:00 p. m., con 30 minutos de preparación entre citas.';
      return;
    }
    availabilityMessage.textContent = 'Consultando horas disponibles…';
    try {
      const query = new URLSearchParams({ date, artist, durationHours: duration });
      const response = await fetch(`${API_BASE_URL}/api/disponibilidad?${query}`);
      const result = await response.json();
      if (requestId !== availabilityRequest) return;
      if (!response.ok) throw new Error(result.error || 'No pudimos consultar las horas.');
      bookingTime.replaceChildren(new Option('Selecciona una hora (opcional)', ''));
      result.slots.forEach(slot => bookingTime.add(new Option(slot.label, slot.value)));
      bookingTime.disabled = result.slots.length === 0;
      availabilityMessage.textContent = result.slots.length
        ? 'Las horas mostradas incluyen la duración elegida y 30 minutos de preparación. La solicitud queda sujeta a confirmación del tatuador.'
        : 'No hay horas libres que permitan completar esa sesión antes de las 9:00 p. m. Prueba otra duración o fecha.';
    } catch (error) {
      if (requestId !== availabilityRequest) return;
      availabilityMessage.textContent = error.message || 'No pudimos consultar la disponibilidad.';
    }
  }
  bookingArtist?.addEventListener('change', refreshAvailableTimes);
  durationSelect?.addEventListener('change', refreshAvailableTimes);
  bookingTime?.addEventListener('change', () => {
    if (bookingTime.value) availabilityMessage.textContent = 'Hora preferida seleccionada. Quedará reservada mientras la cita esté pendiente o confirmada.';
  });

  const form = document.getElementById('booking-form');
  const message = document.getElementById('form-message');
  const depositAcknowledgment = form?.querySelector('[name="depositAcknowledged"]')?.closest('.consent-label');
  if (depositAcknowledgment && !form.querySelector('[name="noShowPolicyAcknowledged"]')) {
    const policyLabel = document.createElement('label');
    policyLabel.className = 'consent-label deposit-consent';
    const policyCheck = document.createElement('input');
    policyCheck.type = 'checkbox'; policyCheck.name = 'noShowPolicyAcknowledged'; policyCheck.required = true;
    const policyCopy = document.createElement('span');
    policyCopy.append('Entiendo que si el estudio confirma mi anticipo y no asisto a la cita, perderé los RD$1,500. ');
    const policyLink = document.createElement('a'); policyLink.href = 'politica-cancelacion.html'; policyLink.target = '_blank'; policyLink.rel = 'noopener noreferrer'; policyLink.textContent = 'Leer política de cancelación y reembolso';
    policyCopy.append(policyLink); policyLabel.append(policyCheck, policyCopy); depositAcknowledgment.after(policyLabel);
  }
  const ideaImageInput = document.getElementById('idea-image');
  const ideaImagePreviewWrap = document.getElementById('idea-image-preview-wrap');
  const ideaImagePreview = document.getElementById('idea-image-preview');
  const ideaImageMessage = document.getElementById('idea-image-message');
  let ideaImagePreviewUrl = '';
  const clearIdeaImagePreview = () => {
    if (ideaImagePreviewUrl) URL.revokeObjectURL(ideaImagePreviewUrl);
    ideaImagePreviewUrl = '';
    if (ideaImageInput) ideaImageInput.value = '';
    if (ideaImagePreview) ideaImagePreview.removeAttribute('src');
    if (ideaImagePreviewWrap) ideaImagePreviewWrap.hidden = true;
  };
  ideaImageInput?.addEventListener('change', () => {
    const file = ideaImageInput.files?.[0];
    if (!file) { clearIdeaImagePreview(); return; }
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type) || file.size > 8 * 1024 * 1024) {
      clearIdeaImagePreview();
      if (ideaImageMessage) ideaImageMessage.textContent = 'Elige una foto JPG, PNG o WebP de hasta 8 MB.';
      return;
    }
    if (ideaImagePreviewUrl) URL.revokeObjectURL(ideaImagePreviewUrl);
    ideaImagePreviewUrl = URL.createObjectURL(file);
    ideaImagePreview.src = ideaImagePreviewUrl;
    ideaImagePreviewWrap.hidden = false;
    if (ideaImageMessage) ideaImageMessage.textContent = '';
  });
  document.getElementById('remove-idea-image')?.addEventListener('click', clearIdeaImagePreview);

  const prepareIdeaImage = async file => {
    if (file.size > 8 * 1024 * 1024) throw new Error('La foto original no puede superar 8 MB.');
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!blob || blob.size > 3 * 1024 * 1024) throw new Error('No pudimos optimizar esa foto. Prueba con otra imagen más pequeña.');
    return new File([blob], 'referencia-tatuaje.jpg', { type: 'image/jpeg' });
  };
  if (!form || !message) return;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    if (!authToken || !currentUser) {
      pendingAppointment = true;
      message.textContent = 'Inicia sesión o crea una cuenta para enviar tu solicitud de cita.';
      openAuth();
      return;
    }
    if (currentUser.role !== 'cliente') {
      message.classList.add('error');
      message.textContent = 'Las citas se solicitan con una cuenta de cliente.';
      return;
    }
    const data = Object.fromEntries(new FormData(form).entries());
    if (!data.preferredDate) delete data.preferredDate;
    data.createdAt = new Date().toISOString();
    const requestBody = new FormData(form);
    requestBody.delete('ideaImage');
    message.classList.remove('error'); message.textContent = 'Enviando tu solicitud…';
    button.disabled = true;
    try {
      const ideaImageFile = ideaImageInput?.files?.[0];
      if (ideaImageFile) {
        message.textContent = 'Optimizando la foto y enviando tu solicitud…';
        requestBody.append('ideaImage', await prepareIdeaImage(ideaImageFile));
      }
      const response = await fetch(`${API_BASE_URL}/api/citas`, {
        method: 'POST', headers: { Authorization: `Bearer ${authToken}` }, body: requestBody
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || 'Error del servidor');
      }
      message.textContent = `¡Gracias, ${data.name}! Recibimos tu solicitud y anotamos ${data.depositMethod} como método preferido. El estudio te enviará los datos de pago. Debes pagar RD$1,500, que se descuentan del precio final; la cita se confirma al verificar el pago.`;
      if (clientForm) {
        const clientName = document.getElementById('client-name');
        const clientPhone = document.getElementById('client-phone');
        const clientEmail = document.getElementById('client-email');
        const clientStyle = document.getElementById('client-style');
        const clientArtist = document.getElementById('client-artist');
        if (clientName) clientName.value = data.name;
        if (data.contact?.includes('@')) {
          if (clientEmail) clientEmail.value = data.contact;
        } else if (clientPhone) clientPhone.value = data.contact;
        if (clientStyle && data.style) {
          const styleMap = { blackwork: 'Blackwork', realismo: 'Realismo', tradicional: 'Tradicional', fineline: 'Fine line', otro: 'Otro / quiero asesoría' };
          clientStyle.value = styleMap[data.style] || '';
        }
        if (clientArtist && data.artist) clientArtist.value = data.artist;
        if (clientFlowMessage) {
          clientFlowMessage.textContent = 'Tu solicitud de cita quedó enviada. Completa este registro para continuar como cliente.';
          clientFlowMessage.hidden = false;
        }
        clientForm.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
      form.reset();
      clearIdeaImagePreview();
      refreshAvailableTimes();
    } catch (error) {
      console.error('No se pudo enviar la solicitud:', error);
      message.classList.add('error');
      message.textContent = error.name === 'TypeError'
        ? 'No pudimos conectar con el estudio. Comprueba que el servidor esté activo e inténtalo otra vez.'
        : error.message;
    } finally { button.disabled = false; }
  });
});
