const dashboard = document.querySelector('#dashboard-content');
let csrf;
let currentUser;
let hostelData = [];

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.method && options.method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}),
      ...options.headers
    }
  });
  const result = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok) throw new Error(result?.error || 'Request failed');
  return result;
}

function text(value) {
  const el = document.createElement('span');
  el.textContent = String(value ?? '');
  return el.innerHTML;
}

function toast(message) {
  const el = document.querySelector('#dashboard-toast');
  el.textContent = message;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 3500);
}

function section(title, content) {
  const wrapper = document.createElement('section');
  wrapper.className = 'rounded-2xl border border-stone-200 bg-white p-5 shadow-sm';
  wrapper.innerHTML = `<h2 class="text-xl font-bold">${text(title)}</h2>${content}`;
  dashboard.append(wrapper);
  return wrapper;
}

async function loadSponsor() {
  const { bookings } = await api('/api/bookings');
  const panel = section('Bookings for your linked student', bookings.length ? '' : '<p class="mt-3 text-sm text-slate-500">No reservations are available.</p>');
  const list = document.createElement('div');
  list.className = 'mt-4 divide-y';
  bookings.forEach(booking => {
    const row = document.createElement('div');
    row.className = 'flex flex-wrap justify-between gap-3 py-3';
    row.innerHTML = `<span>${text(booking.booking_ref)} · ${text(booking.hostel_name)} room ${text(booking.room_number)}</span><span class="capitalize">${text(booking.status)} · KES ${Number(booking.paid_amount).toLocaleString()} paid</span>`;
    list.append(row);
  });
  panel.append(list);
}

async function loadWarden() {
  const hostelsResult = await api('/api/hostels');
  hostelData = hostelsResult.hostels;
  const roomPanel = section('Room management', `
    <form id="room-form" class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
      <label class="text-sm">Hostel<select name="hostelId" class="form-input">${hostelData.map(hostel => `<option value="${hostel.id}">${text(hostel.name)}</option>`).join('')}</select></label>
      <label class="text-sm">Room number<input name="roomNumber" required maxlength="20" class="form-input"></label>
      <label class="text-sm">Price / semester<input name="pricePerSemester" type="number" min="0" required class="form-input"></label>
      <label class="text-sm">Capacity<input name="capacity" type="number" min="1" max="20" required class="form-input"></label>
      <label class="text-sm lg:col-span-2">Amenities (comma separated)<input name="amenities" class="form-input"></label>
      <button class="rounded-lg bg-forest px-4 py-2 font-semibold text-white">Add room</button>
    </form>
    <div id="warden-rooms" class="mt-5 divide-y"></div>`);
  roomPanel.querySelector('#room-form').addEventListener('submit', createRoom);
  await loadWardenRooms(roomPanel.querySelector('#warden-rooms'));
  const bookingPanel = section('Check-in / check-out', '<div id="warden-bookings" class="mt-4 divide-y"></div>');
  const { bookings } = await api('/api/admin/bookings?limit=100');
  const bookingList = bookingPanel.querySelector('#warden-bookings');
  bookings.forEach(booking => {
    const row = document.createElement('div');
    row.className = 'flex flex-wrap items-center justify-between gap-3 py-3';
    const action = booking.currently_checked_in
      ? `<button data-action="check-out" data-id="${booking.id}" class="rounded-lg border border-stone-300 px-3 py-2 text-sm">Check out</button>`
      : !booking.checked_in_at && booking.status === 'paid' ? `<button data-action="check-in" data-id="${booking.id}" class="rounded-lg bg-forest px-3 py-2 text-sm font-semibold text-white">Check in</button>` : '';
    row.innerHTML = `<div><p class="font-semibold">${text(booking.student_name)} · ${text(booking.booking_ref)}</p><p class="text-sm text-slate-500">${text(booking.hostel_name)} room ${text(booking.room_number)} · ${text(booking.status)}</p></div>${action}`;
    bookingList.append(row);
  });
  bookingList.addEventListener('click', event => handleOccupancyAction(event));
}

async function loadWardenRooms(container) {
  const { rooms } = await api('/api/rooms?limit=100');
  container.replaceChildren();
  rooms.forEach(room => {
    const row = document.createElement('div');
    row.className = 'flex flex-wrap items-center justify-between gap-3 py-3';
    row.innerHTML = `<div><p class="font-semibold">${text(room.hostel_name)} · ${text(room.room_number)}</p><p class="text-sm text-slate-500">KES ${Number(room.price_per_semester).toLocaleString()} · ${room.occupancy}/${room.capacity} occupied</p></div>
      <div class="flex gap-2"><button data-room-edit="${room.id}" class="rounded-lg border border-stone-300 px-3 py-2 text-sm">Edit</button><button data-room-remove="${room.id}" class="rounded-lg border border-red-300 px-3 py-2 text-sm text-red-700">Remove</button></div>`;
    container.append(row);
  });
  container.onclick = async event => {
    const removeId = event.target.closest('[data-room-remove]')?.dataset.roomRemove;
    if (removeId) {
      if (!confirm('Remove this room from the catalogue?')) return;
      try { await api(`/api/admin/rooms/${removeId}`, { method: 'DELETE' }); toast('Room removed'); await loadWardenRooms(container); }
      catch (error) { toast(error.message); }
    }
    const editId = event.target.closest('[data-room-edit]')?.dataset.roomEdit;
    if (editId) {
      const { rooms } = await api('/api/rooms?limit=100');
      const room = rooms.find(item => item.id === Number(editId));
      if (!room) return;
      const form = document.querySelector('#room-form');
      form.elements.hostelId.value = room.hostel_id;
      form.elements.roomNumber.value = room.room_number;
      form.elements.pricePerSemester.value = room.price_per_semester;
      form.elements.capacity.value = room.capacity;
      form.elements.amenities.value = room.amenities.join(', ');
      form.dataset.editId = room.id;
      form.querySelector('button').textContent = 'Save room';
      form.scrollIntoView({ behavior: 'smooth' });
    }
  };
}

async function createRoom(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  data.hostelId = Number(data.hostelId);
  data.pricePerSemester = Number(data.pricePerSemester);
  data.capacity = Number(data.capacity);
  data.amenities = data.amenities.split(',').map(item => item.trim()).filter(Boolean);
  try {
    const editId = form.dataset.editId;
    await api(editId ? `/api/admin/rooms/${editId}` : '/api/admin/rooms', {
      method: editId ? 'PUT' : 'POST',
      body: JSON.stringify(data)
    });
    delete form.dataset.editId;
    form.reset();
    form.querySelector('button').textContent = 'Add room';
    toast(editId ? 'Room updated' : 'Room added');
    await loadWardenRooms(document.querySelector('#warden-rooms'));
  } catch (error) { toast(error.message); }
}

async function handleOccupancyAction(event) {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const path = button.dataset.action === 'check-in' ? 'check-in' : 'check-out';
  try {
    await api(`/api/admin/bookings/${button.dataset.id}/${path}`, { method: 'POST', body: '{}' });
    toast(`Student checked ${path === 'check-in' ? 'in' : 'out'}`);
    dashboard.replaceChildren();
    await loadWarden();
  } catch (error) { toast(error.message); }
}

async function loadFinance() {
  const panel = section('Transaction review', `
    <div class="mt-4 flex flex-wrap gap-3">
      <button id="reconcile-mpesa" class="rounded-lg bg-forest px-4 py-2 font-semibold text-white">Reconcile M-PESA</button>
      <a href="/api/admin/transactions.csv" class="rounded-lg border border-stone-300 px-4 py-2 font-semibold">Export CSV</a>
    </div><div id="finance-transactions" class="mt-4 divide-y"></div>`);
  panel.querySelector('#reconcile-mpesa').addEventListener('click', async () => {
    try { const result = await api('/api/admin/mpesa/reconcile', { method: 'POST', body: '{}' }); toast(`Checked ${result.checked} M-PESA payments`); dashboard.replaceChildren(); await loadFinance(); }
    catch (error) { toast(error.message); }
  });
  const { transactions } = await api('/api/admin/transactions?limit=100');
  const list = panel.querySelector('#finance-transactions');
  transactions.forEach(transaction => {
    const row = document.createElement('div');
    row.className = 'flex flex-wrap items-center justify-between gap-3 py-3';
    const review = transaction.status === 'awaiting_verification'
      ? `<div class="flex gap-2"><button data-verify="true" data-id="${transaction.id}" class="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white">Verify</button><button data-verify="false" data-id="${transaction.id}" class="rounded-lg border border-red-300 px-3 py-2 text-sm text-red-700">Reject</button></div>` : '';
    row.innerHTML = `<div><p class="font-semibold">${text(transaction.booking_ref)} · ${text(transaction.student_name)}</p><p class="text-sm capitalize text-slate-500">${text(transaction.provider)} · ${text(transaction.status)} · ${text(transaction.bank_reference || '')}</p></div><div class="text-right"><p>KES ${Number(transaction.amount).toLocaleString()}</p>${review}</div>`;
    list.append(row);
  });
  list.addEventListener('click', async event => {
    const button = event.target.closest('[data-verify]');
    if (!button) return;
    try {
      await api(`/api/admin/transactions/${button.dataset.id}/verify`, { method: 'POST', body: JSON.stringify({ approve: button.dataset.verify === 'true' }) });
      toast('Payment review saved');
      dashboard.replaceChildren();
      await loadFinance();
    } catch (error) { toast(error.message); }
  });
}

async function loadDean() {
  const reports = await api('/api/admin/reports');
  section('Dean reports', `
    <div class="mt-4 flex flex-wrap gap-3"><a href="/api/admin/reports.csv" class="rounded-lg border border-stone-300 px-4 py-2 font-semibold">Export CSV</a>
    <a href="/api/admin/reports.pdf" class="rounded-lg bg-forest px-4 py-2 font-semibold text-white">Export PDF</a></div>
    <div class="mt-5 grid gap-6 lg:grid-cols-2">
      <div><h3 class="mb-2 font-semibold">Occupancy per hostel</h3><canvas id="occupancy-chart" aria-label="Occupancy per hostel"></canvas></div>
      <div><h3 class="mb-2 font-semibold">Revenue per payment method (KES)</h3><canvas id="revenue-chart" aria-label="Revenue per payment method"></canvas></div>
      <div class="lg:col-span-2"><h3 class="mb-2 font-semibold">Bookings per semester</h3><canvas id="semester-chart" aria-label="Bookings per semester"></canvas></div>
    </div>`);
  const colors = ['#123c31', '#d5a12b', '#198754', '#4b78a8', '#bd5d38'];
  new Chart(document.querySelector('#occupancy-chart'), {
    type: 'bar',
    data: { labels: reports.occupancy.map(item => item.hostel_name), datasets: [
      { label: 'Occupied', data: reports.occupancy.map(item => item.occupied), backgroundColor: colors[0] },
      { label: 'Available', data: reports.occupancy.map(item => Math.max(0, item.capacity - item.occupied)), backgroundColor: '#d8e6dd' }
    ] },
    options: { responsive: true, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } } }
  });
  new Chart(document.querySelector('#revenue-chart'), {
    type: 'doughnut',
    data: { labels: reports.revenue.map(item => item.provider), datasets: [{ data: reports.revenue.map(item => item.amount), backgroundColor: colors }] },
    options: { responsive: true }
  });
  new Chart(document.querySelector('#semester-chart'), {
    type: 'bar',
    data: { labels: reports.bookingsPerSemester.map(item => item.semester_start), datasets: [{ label: 'Bookings', data: reports.bookingsPerSemester.map(item => item.bookings), backgroundColor: colors[1] }] },
    options: { responsive: true, scales: { y: { beginAtZero: true } } }
  });
  const { logs } = await api('/api/admin/audit-logs?limit=20');
  const logPanel = section('Sensitive-action audit log', '');
  const list = document.createElement('div');
  list.className = 'mt-3 divide-y';
  logs.forEach(log => {
    const row = document.createElement('div');
    row.className = 'py-2 text-sm';
    row.textContent = `${log.created_at} · ${log.actor_name || 'System'} · ${log.action} · ${log.entity_type} ${log.entity_id}`;
    list.append(row);
  });
  logPanel.append(list);
}

(async () => {
  try {
    const token = await fetch('/api/csrf-token').then(response => response.json());
    csrf = token.csrfToken;
    const session = await api('/api/auth/me');
    currentUser = session.user;
    dashboard.replaceChildren();
    document.querySelector('#dashboard-user').textContent = `${currentUser.name} · ${currentUser.role.replaceAll('_', ' ')}`;
    const roleTitles = { sponsor: 'Sponsor dashboard', warden: 'Warden dashboard', finance_officer: 'Finance dashboard', dean: 'Dean dashboard' };
    document.querySelector('#dashboard-title').textContent = roleTitles[currentUser.role] || 'Student dashboard';
    document.querySelector('#role-label').textContent = currentUser.role.replaceAll('_', ' ');
    if (currentUser.role === 'sponsor') await loadSponsor();
    else if (currentUser.role === 'warden') await loadWarden();
    else if (currentUser.role === 'finance_officer') await loadFinance();
    else if (currentUser.role === 'dean') await loadDean();
    else dashboard.innerHTML = '<p class="rounded-xl bg-white p-6">Use the room catalogue and My bookings to manage your reservation.</p>';
  } catch (error) {
    dashboard.innerHTML = `<p class="rounded-xl bg-white p-6 text-red-700">${text(error.message)}. <a class="font-semibold" href="/#login">Sign in</a></p>`;
  }
})();
