const confirmation = document.querySelector('#confirmation');
const query = new URLSearchParams(location.search);
const bookingQuery = query.get('booking') || query.get('bookingRef');
const endpoint = bookingQuery
  ? `/api/bookings/reference/${encodeURIComponent(bookingQuery)}`
  : `/api/bookings/${encodeURIComponent(query.get('id') || '')}`;

fetch('/api/csrf-token')
  .then(() => fetch(endpoint))
  .then(async response => {
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Unable to load confirmation');
    return result.booking;
  })
  .then(booking => {
    confirmation.innerHTML = `
      <section class="rounded-3xl border border-stone-200 bg-white p-8 text-center shadow-sm">
        <div class="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-800">✓</div>
        <p class="mt-5 text-sm font-semibold uppercase tracking-wider text-emerald-800">Booking confirmation</p>
        <h1 class="mt-2 text-3xl font-bold">${escapeHtml(booking.booking_ref)}</h1>
        <p class="mt-3 text-slate-600">${escapeHtml(booking.hostel_name)}, room ${escapeHtml(booking.room_number)}</p>
        <p class="mt-1 text-sm capitalize text-slate-500">Status: ${escapeHtml(booking.status.replace('_', ' '))}</p>
        <p class="mt-5">KES ${Number(booking.paid_amount).toLocaleString()} paid of KES ${Number(booking.total_amount).toLocaleString()}</p>
        <div class="mt-7 flex flex-wrap justify-center gap-3">
          <a href="/api/bookings/${booking.id}/receipt.pdf" class="rounded-xl bg-forest px-5 py-3 font-semibold text-white">Download PDF receipt</a>
          <a href="/booking.html?id=${booking.id}" class="rounded-xl border border-stone-300 px-5 py-3 font-semibold">View booking</a>
        </div>
      </section>`;
  })
  .catch(error => { confirmation.innerHTML = `<p class="rounded-xl bg-white p-6 text-red-700">${escapeHtml(error.message)}. <a href="/#login" class="font-semibold">Sign in</a></p>`; });

function escapeHtml(value) {
  const element = document.createElement('span');
  element.textContent = value;
  return element.innerHTML;
}
