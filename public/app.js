let demoAccounts = [];
let csrf;

async function getCsrf() {
  const response = await fetch('/api/csrf-token');
  csrf = (await response.json()).csrfToken;
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.method && options.method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}), ...options.headers }
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Request failed');
  return payload;
}

function notify(message) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3200);
}

function safeText(value) {
  const span = document.createElement('span');
  span.textContent = value;
  return span.innerHTML;
}

function renderDemoAccounts(accounts) {
  demoAccounts = accounts;
  const container = document.querySelector('#demo-accounts');
  if (!accounts.length) {
    container.closest('.mt-5').classList.add('hidden');
    return;
  }
  container.innerHTML = demoAccounts.map((account, index) => `
    <button type="button" data-demo="${index}" class="flex w-full items-center justify-between rounded-lg bg-stone-100 px-3 py-2 text-left text-xs hover:bg-emerald-50">
      <span><strong>${account.role}</strong> · ${account.name}</span><span class="font-semibold text-forest">Sign in</span>
    </button>`).join('');
}

async function loadHostels() {
  const { hostels } = await api('/api/hostels');
  const select = document.querySelector('#hostel-filter');
  hostels.forEach(hostel => {
    const option = document.createElement('option');
    option.value = hostel.id;
    option.textContent = hostel.name;
    select.append(option);
  });
}

async function loadRooms() {
  const values = Object.fromEntries(new FormData(document.querySelector('#filters')));
  const params = new URLSearchParams(Object.entries(values).filter(([, value]) => value));
  const { rooms, pagination } = await api(`/api/rooms?${params}`);
  document.querySelector('#room-count').textContent = `${pagination.total} room${pagination.total === 1 ? '' : 's'} found`;
  const list = document.querySelector('#room-list');
  if (!rooms.length) {
    list.innerHTML = '<p class="rounded-xl bg-white p-6 text-slate-500">No rooms match those filters. Try changing your search.</p>';
    return;
  }
  list.innerHTML = rooms.map(room => `
    <a class="room-card block rounded-2xl border border-stone-200 bg-white p-5" href="/room/${room.id}">
      <div class="flex items-start justify-between gap-2"><div><p class="text-xs font-semibold uppercase tracking-wider text-emerald-800">${safeText(room.hostel_name)}</p><h3 class="mt-1 text-xl font-bold">Room ${safeText(room.room_number)}</h3></div>
        <span class="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">${room.available_beds} bed${room.available_beds === 1 ? '' : 's'} free</span></div>
      <p class="mt-3 text-sm capitalize text-slate-500">${safeText(room.gender_block)} block · ${room.occupancy}/${room.capacity} occupied</p>
      <p class="mt-5 text-lg font-bold">KES ${Number(room.price_per_semester).toLocaleString()} <span class="text-sm font-normal text-slate-500">/ semester</span></p>
    </a>`).join('');
}

async function checkSession() {
  try {
    const { user } = await api('/api/auth/me');
    document.querySelector('#auth-forms').classList.add('hidden');
    document.querySelector('#signed-in').classList.remove('hidden');
    document.querySelector('#signed-in-copy').textContent = `Welcome, ${user.name}. Your role is ${user.role.replace('_', ' ')}.`;
    document.querySelector('#dashboard-link').classList.toggle('hidden', user.role === 'student');
    document.querySelector('#login-link').classList.add('hidden');
    document.querySelector('#logout-button').classList.remove('hidden');
    document.querySelector('#user-label').textContent = `${user.name} · ${user.role.replace('_', ' ')}`;
    document.querySelector('#user-label').classList.remove('hidden');
  } catch { /* Visitors are expected to be signed out. */ }
}

document.querySelector('#demo-accounts').addEventListener('click', async event => {
  const button = event.target.closest('[data-demo]');
  if (!button) return;
  const account = demoAccounts[Number(button.dataset.demo)];
  document.querySelector('#login-form').elements.email.value = account.email;
  document.querySelector('#login-form').elements.password.value = account.password;
  try {
    const user = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: account.email, password: account.password }) });
    notify(`Signed in as ${user.role.replace('_', ' ')}`);
    await checkSession();
  } catch (error) { notify(error.message); }
});

document.querySelector('#login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  try {
    const user = await api('/api/auth/login', { method: 'POST', body: JSON.stringify(data) });
    notify(`Welcome, ${user.name}`);
    await checkSession();
  } catch (error) { notify(error.message); }
});

document.querySelector('#register-form').addEventListener('submit', async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  try {
    await api('/api/auth/register', { method: 'POST', body: JSON.stringify(data) });
    document.querySelector('#login-form').elements.email.value = data.email;
    document.querySelector('#login-form').elements.password.value = data.password;
    notify('Account created. Sign in to continue.');
    event.currentTarget.reset();
  } catch (error) { notify(error.message); }
});

document.querySelector('#logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST', body: '{}' });
    location.reload();
  } catch (error) { notify(error.message); }
});

document.querySelector('#filters').addEventListener('submit', event => {
  event.preventDefault();
  loadRooms().catch(error => notify(error.message));
});

(async () => {
  try {
    await getCsrf();
    const { demoAccounts: accounts } = await api('/api/demo-accounts');
    renderDemoAccounts(accounts);
    await Promise.all([loadHostels(), loadRooms(), checkSession()]);
  } catch (error) { notify(error.message); }
})();
