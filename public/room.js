const roomId = Number(location.pathname.split('/').pop());
const container = document.querySelector('#room-detail');

fetch(`/api/rooms/${roomId}`)
  .then(async response => {
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Unable to load room');
    return payload.room;
  })
  .then(room => {
    container.innerHTML = `
      <p class="text-sm font-semibold uppercase tracking-wider text-emerald-800">${escapeHtml(room.hostel_name)}</p>
      <div class="mt-2 flex flex-wrap items-start justify-between gap-4"><div><h1 class="text-4xl font-bold">Room ${escapeHtml(room.room_number)}</h1><p class="mt-2 capitalize text-slate-500">${escapeHtml(room.gender_block)} block · ${escapeHtml(room.hostel_description)}</p></div>
        <span class="rounded-full bg-emerald-100 px-4 py-2 font-semibold text-emerald-900">${room.available_beds} bed${room.available_beds === 1 ? '' : 's'} available</span></div>
      <div class="mt-8 grid gap-6 md:grid-cols-3">
        <section class="rounded-2xl border border-stone-200 bg-white p-6 md:col-span-2"><h2 class="text-xl font-bold">Room overview</h2>
          <div class="mt-5 grid grid-cols-2 gap-4"><div><p class="text-sm text-slate-500">Capacity</p><p class="mt-1 font-semibold">${room.capacity} students</p></div><div><p class="text-sm text-slate-500">Current occupancy</p><p class="mt-1 font-semibold">${room.occupancy} of ${room.capacity}</p></div>
          <div class="col-span-2"><p class="text-sm text-slate-500">Amenities</p><div class="mt-2 flex flex-wrap gap-2">${room.amenities.map(item => `<span class="rounded-full bg-stone-100 px-3 py-1 text-sm">${escapeHtml(item)}</span>`).join('')}</div></div></div>
        </section>
        <section class="rounded-2xl bg-forest p-6 text-white"><p class="text-sm text-emerald-100">Price per semester</p><p class="mt-2 text-3xl font-bold">KES ${Number(room.price_per_semester).toLocaleString()}</p><a href="/#rooms" class="mt-6 inline-block rounded-xl bg-amber-300 px-4 py-2 font-semibold text-slate-900">Back to rooms</a></section>
      </div>`;
    const priceCard = container.querySelector('.bg-forest');
    if (room.available_beds > 0) {
      const reserve = document.createElement('button');
      reserve.type = 'button';
      reserve.textContent = 'Reserve this room';
      reserve.className = 'mt-3 w-full rounded-xl bg-white px-4 py-3 font-semibold text-forest';
      reserve.addEventListener('click', reserveRoom);
      priceCard.append(reserve);
    }
  })
  .catch(error => { container.innerHTML = `<p class="rounded-xl bg-white p-6 text-red-700">${escapeHtml(error.message)}</p>`; });

async function reserveRoom() {
  try {
    const csrfResponse = await fetch('/api/csrf-token');
    const { csrfToken } = await csrfResponse.json();
    const response = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ roomId })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Unable to reserve room');
    location.href = `/booking.html?id=${result.booking.id}`;
  } catch (error) {
    if (error.message === 'Authentication required') location.href = '/#login';
    else showError(error.message);
  }
}

function showError(message) {
  const error = document.createElement('p');
  error.className = 'mt-3 text-sm text-amber-100';
  error.textContent = message;
  container.querySelector('.bg-forest').append(error);
}

function escapeHtml(value) {
  const element = document.createElement('span');
  element.textContent = value;
  return element.innerHTML;
}
