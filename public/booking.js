const content = document.querySelector('#booking-content');
let csrfToken;

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.method && options.method !== 'GET' || url.startsWith('/api/payments/mpesa/status/')
        ? { 'X-CSRF-Token': csrfToken } : {}),
      ...options.headers
    }
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed');
  return result;
}

function escapeText(value) {
  const el = document.createElement('span');
  el.textContent = String(value ?? '');
  return el.innerHTML;
}

function showToast(message) {
  const toast = document.querySelector('#booking-toast');
  toast.textContent = message;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3500);
}

async function loadMyBookings() {
  const { bookings } = await jsonRequest('/api/bookings');
  content.innerHTML = `
    <p class="text-sm font-semibold uppercase tracking-wider text-emerald-800">Student portal</p>
    <h1 class="mt-2 text-3xl font-bold">My bookings</h1>
    ${bookings.length ? `<div class="mt-6 grid gap-4">${bookings.map(booking => `
      <a href="/booking.html?id=${booking.id}" class="block rounded-2xl border border-stone-200 bg-white p-5 hover:border-emerald-600">
        <div class="flex flex-wrap justify-between gap-3"><div><p class="text-sm text-slate-500">${escapeText(booking.booking_ref)}</p>
          <h2 class="mt-1 text-xl font-bold">${escapeText(booking.hostel_name)} · Room ${escapeText(booking.room_number)}</h2></div>
          <span class="rounded-full bg-stone-100 px-3 py-1 text-sm capitalize">${escapeText(booking.status.replace('_', ' '))}</span></div>
        <p class="mt-3 text-sm">KES ${Number(booking.paid_amount).toLocaleString()} paid of ${Number(booking.total_amount).toLocaleString()}</p>
      </a>`).join('')}</div>` : '<p class="mt-5 rounded-xl bg-white p-6 text-slate-500">You have no bookings yet. Browse rooms to reserve one.</p>'}
    <a href="/#rooms" class="mt-6 inline-block rounded-lg bg-forest px-4 py-2 font-semibold text-white">Browse rooms</a>`;
}

function renderBooking(booking, transactions, providers, demoMode) {
  const balance = Math.max(0, booking.total_amount - booking.paid_amount);
  const pendingAmount = transactions
    .filter(payment => payment.kind === 'payment' && ['pending', 'awaiting_verification'].includes(payment.status))
    .reduce((total, payment) => total + payment.amount, 0);
  const payableBalance = Math.max(0, balance - pendingAmount);
  content.innerHTML = `
    <p class="text-sm font-semibold uppercase tracking-wider text-emerald-800">Reservation ${escapeText(booking.booking_ref)}</p>
    <h1 class="mt-2 text-3xl font-bold">${escapeText(booking.hostel_name)} · Room ${escapeText(booking.room_number)}</h1>
    <div class="mt-6 grid gap-5 lg:grid-cols-[1fr_.8fr]">
      <section class="rounded-2xl border border-stone-200 bg-white p-6">
        <h2 class="text-xl font-bold">Booking details</h2>
        <dl class="mt-4 grid grid-cols-2 gap-4 text-sm">
          <div><dt class="text-slate-500">Status</dt><dd class="mt-1 font-semibold capitalize">${escapeText(booking.status.replace('_', ' '))}</dd></div>
          <div><dt class="text-slate-500">Semester starts</dt><dd class="mt-1 font-semibold">${escapeText(booking.semester_start)}</dd></div>
          <div><dt class="text-slate-500">Total</dt><dd class="mt-1 font-semibold">KES ${Number(booking.total_amount).toLocaleString()}</dd></div>
          <div><dt class="text-slate-500">Paid</dt><dd class="mt-1 font-semibold">KES ${Number(booking.paid_amount).toLocaleString()}</dd></div>
          <div><dt class="text-slate-500">Balance</dt><dd class="mt-1 font-semibold">KES ${balance.toLocaleString()}</dd></div>
          <div><dt class="text-slate-500">Hold expires</dt><dd class="mt-1 font-semibold">${['pending', 'partially_paid'].includes(booking.status) ? new Date(booking.hold_expires_at).toLocaleString() : '—'}</dd></div>
        </dl>
        <div class="mt-6 flex flex-wrap gap-3">
          <a href="/api/bookings/${booking.id}/receipt.pdf" class="rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold">Download receipt (PDF)</a>
          ${!['cancelled', 'refunded'].includes(booking.status) ? `<button id="cancel-booking" class="rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-700">Cancel reservation</button>` : ''}
        </div>
        ${transactions.length ? `<div class="mt-7 border-t pt-5"><h3 class="font-semibold">Payments</h3><div class="mt-3 space-y-2">        ${transactions.map(payment => `
        <div class="flex flex-wrap justify-between gap-3 text-sm"><span class="capitalize">${escapeText(payment.provider.replace('_', ' '))} · ${escapeText(payment.kind)}</span>
        <span>KES ${Number(payment.amount).toLocaleString()} · ${escapeText(payment.status.replace('_', ' '))}
          ${demoMode && payment.status === 'pending' && payment.kind === 'payment' ? `<button data-payment-fail="${payment.id}" class="ml-2 text-red-700 underline">Simulate failure</button>` : ''}</span></div>`).join('')}</div></div>` : ''}
      </section>
      <section class="rounded-2xl bg-white p-6 shadow-sm">
        <h2 class="text-xl font-bold">Make a payment</h2>
        ${payableBalance > 0 && !['cancelled', 'refunded'].includes(booking.status) ? `
          <form id="payment-form" class="mt-4 space-y-3">
            <label class="block text-sm font-medium">Payment method<select name="provider" class="form-input">${providers.filter(item => item.enabled).map(item => `<option value="${item.id}">${escapeText(item.name)}</option>`).join('')}</select></label>
            <label id="payment-phone-wrap" class="block text-sm font-medium">Your M-PESA phone<input name="phone" type="tel" placeholder="07XX XXX XXX" class="form-input"></label>
            <label id="payment-reference-wrap" class="hidden text-sm font-medium">Deposit / cash reference<input name="reference" maxlength="100" class="form-input"></label>
            <label class="block text-sm font-medium">Amount (KES)<input name="amount" type="number" min="1" max="${payableBalance}" value="${payableBalance}" required class="form-input"></label>
            <p class="text-xs text-slate-500">Partial payments are allowed. A reservation is held for 24 hours until paid. ${pendingAmount ? `KES ${pendingAmount.toLocaleString()} is already in payment review.` : ''}</p>
            <button class="w-full rounded-xl bg-forest px-4 py-3 font-semibold text-white">Continue to payment</button>
          </form>
          <div id="payment-result" class="mt-4"></div>` : pendingAmount > 0 && !['cancelled', 'refunded'].includes(booking.status)
          ? `<p class="mt-4 text-sm text-slate-500">KES ${pendingAmount.toLocaleString()} is pending. Wait for the payment result or verify the bank reference.</p>`
          : '<p class="mt-4 text-sm text-slate-500">No payment is due for this booking.</p>'}
      </section>
    </div>
    <a href="/booking.html" class="mt-6 inline-block text-sm font-semibold text-forest">← All my bookings</a>`;

  const paymentForm = content.querySelector('#payment-form');
  if (paymentForm) {
    const providerField = paymentForm.elements.provider;
    const updateFields = () => {
      content.querySelector('#payment-phone-wrap').classList.toggle('hidden', providerField.value !== 'mpesa');
      content.querySelector('#payment-reference-wrap').classList.toggle('hidden', providerField.value !== 'bank');
      paymentForm.elements.phone.required = providerField.value === 'mpesa';
      paymentForm.elements.reference.required = providerField.value === 'bank';
    };
    providerField.addEventListener('change', updateFields);
    updateFields();
    paymentForm.addEventListener('submit', event => submitPayment(event, booking.id));
  }
  const cancelButton = content.querySelector('#cancel-booking');
  if (cancelButton) cancelButton.addEventListener('click', () => cancelReservation(booking.id));
  content.onclick = async event => {
    const failureButton = event.target.closest('[data-payment-fail]');
    if (!failureButton) return;
    try {
      await jsonRequest(`/api/payments/${failureButton.dataset.paymentFail}/simulate-failure`, { method: 'POST', body: '{}' });
      showToast('Demo payment marked as failed');
      await loadBooking(booking.id);
    } catch (error) { showToast(error.message); }
  };
}

async function submitPayment(event, bookingId) {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.currentTarget));
  values.amount = Number(values.amount);
  try {
    const { payment } = await jsonRequest(`/api/bookings/${bookingId}/payments`, {
      method: 'POST', body: JSON.stringify(values)
    });
    if (payment.checkoutUrl) {
      location.href = payment.checkoutUrl;
      return;
    }
    const result = document.querySelector('#payment-result');
    result.innerHTML = `<p class="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">${escapeText(payment.message)}</p>`;
    if (payment.simulateFailureAvailable) {
      const fail = document.createElement('button');
      fail.className = 'mt-3 rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-700';
      fail.textContent = 'Simulate payment failure';
      fail.addEventListener('click', async () => {
        try {
          await jsonRequest(`/api/payments/${payment.paymentId}/simulate-failure`, { method: 'POST', body: '{}' });
          showToast('Demo payment marked as failed');
          await loadBooking(bookingId);
        } catch (error) { showToast(error.message); }
      });
      result.append(fail);
      result.append(document.createTextNode(' '));
      const status = document.createElement('span');
      status.className = 'text-sm text-slate-500';
      status.textContent = 'Checking payment status…';
      result.append(status);
      let attempts = 0;
      const poll = setInterval(async () => {
        attempts += 1;
        try {
          const current = await jsonRequest(`/api/bookings/${bookingId}`);
          const transaction = current.transactions.find(item => item.id === payment.paymentId);
          if (transaction && transaction.status === 'pending' && transaction.provider === 'mpesa' && !payment.simulated) {
            await jsonRequest(`/api/payments/mpesa/status/${payment.paymentId}`);
          }
          if (!transaction || transaction.status !== 'pending') {
            clearInterval(poll);
            await loadBooking(bookingId);
          } else if (attempts >= 12) {
            clearInterval(poll);
            status.textContent = 'Still waiting. Refresh this page to check again.';
          }
        } catch (error) { clearInterval(poll); showToast(error.message); }
      }, 1000);
    }
  } catch (error) { showToast(error.message); }
}

async function cancelReservation(id) {
  if (!confirm('Cancel this reservation? Refunds follow the published cancellation policy.')) return;
  try {
    const { booking } = await jsonRequest(`/api/bookings/${id}/cancel`, { method: 'POST', body: '{}' });
    showToast(`Reservation cancelled. Refund: KES ${Number(booking.refund_amount).toLocaleString()}`);
    await loadBooking(id);
  } catch (error) { showToast(error.message); }
}

async function loadBooking(id) {
  const [{ booking, transactions }, { providers, demoMode }] = await Promise.all([
    jsonRequest(`/api/bookings/${id}`),
    jsonRequest('/api/payments/providers')
  ]);
  renderBooking(booking, transactions, providers, demoMode);
}

(async () => {
  try {
    const csrf = await fetch('/api/csrf-token');
    csrfToken = (await csrf.json()).csrfToken;
    const id = new URLSearchParams(location.search).get('id');
    if (id) await loadBooking(encodeURIComponent(id));
    else await loadMyBookings();
  } catch (error) {
    content.innerHTML = `<div class="rounded-xl bg-white p-6"><p>${escapeText(error.message)}</p><a href="/#login" class="mt-3 inline-block font-semibold text-forest">Sign in</a></div>`;
  }
})();
