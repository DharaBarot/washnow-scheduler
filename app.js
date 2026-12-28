import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const $ = (selector) => document.querySelector(selector);
const setupPanel = $('#setup-panel');
const loginPanel = $('#login-panel');
const scheduler = $('#scheduler');
const notice = $('#notice');
const CURRENT_VEHICLE = 'washnow-vehicle-1';
let supabase;
const DEFAULT_URL = 'https://cbworxcnxojlaqdvdols.supabase.co';
const DEFAULT_KEY = 'sb_publishable_T2BR_zjc6q2hOTW0CENiUQ_tlzoCWdm';
let noticeTimer;
let activeSlotHour = 8;

function showNotice(message, error = false) {
  notice.textContent = message;
  notice.classList.toggle('error', error);
  notice.classList.remove('hidden');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.add('hidden'), 4500);
}
function dateValue(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}
function showLogin() { setupPanel.classList.add('hidden'); scheduler.classList.add('hidden'); loginPanel.classList.remove('hidden'); $('#signout').classList.add('hidden'); }
async function init() {
  const url = localStorage.getItem('washnow_supabase_url') || DEFAULT_URL;
  const key = localStorage.getItem('washnow_supabase_anon_key') || DEFAULT_KEY;
  if (!url || !key) { setupPanel.classList.remove('hidden'); return; }
  supabase = createClient(url, key);
  const { data: { session } } = await supabase.auth.getSession();
  if (session) await showScheduler(); else showLogin();
  supabase.auth.onAuthStateChange((_event, sessionNow) => { if (sessionNow) showScheduler(); else showLogin(); });
}

$('#setup-form').addEventListener('submit', (event) => {
  event.preventDefault(); const data = new FormData(event.currentTarget);
  localStorage.setItem('washnow_supabase_url', String(data.get('url')).trim().replace(/\/$/, ''));
  localStorage.setItem('washnow_supabase_anon_key', String(data.get('key')).trim());
  supabase = createClient(localStorage.getItem('washnow_supabase_url'), localStorage.getItem('washnow_supabase_anon_key'));
  setupPanel.classList.add('hidden'); showLogin();
});
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const data = new FormData(event.currentTarget);
  const { error } = await supabase.auth.signInWithPassword({ email: data.get('email'), password: data.get('password') });
  if (error) showNotice(error.message, true); else await showScheduler();
});
$('#signout').addEventListener('click', async () => { await supabase.auth.signOut(); });

$('#selected-date').value = dateValue();
$('#selected-date').addEventListener('change', loadSlots);
$('#date-prev').addEventListener('click', () => shiftDate(-1));
$('#date-next').addEventListener('click', () => shiftDate(1));
$('#date-today').addEventListener('click', () => { $('#selected-date').value = dateValue(); loadSlots(); });

$('#booking-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.currentTarget));
  const start = Number(values.start_time.slice(0, 2));
  const end = start + Number(values.duration_hours);
  const booking = {
    booking_date: values.booking_date,
    start_time: `${String(start).padStart(2, '0')}:00`,
    end_time: `${String(end).padStart(2, '0')}:00`,
    customer_name: values.customer_name.trim(),
    wash_type: values.wash_type,
    vehicle_id: CURRENT_VEHICLE
  };
  const { error } = await supabase.rpc('create_washnow_booking', { booking });
  if (error) { showNotice(error.message, true); return; }
  $('#booking-dialog').close();
  showNotice('Slot booked.');
  await loadSlots();
});

$('#detail-bookings').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-cancel-id]');
  if (!button) return;
  button.disabled = true;
  const { error } = await supabase.rpc('cancel_washnow_booking', { booking_id: button.dataset.cancelId });
  if (error) { button.disabled = false; showNotice(error.message, true); return; }
  showNotice('Booking cancelled.'); await loadSlots();
  const day = $('#selected-date').value;
  const { data, error: refreshError } = await supabase.from('washnow_bookings').select('*').eq('booking_date', day).eq('vehicle_id', CURRENT_VEHICLE).eq('status', 'booked').order('start_time');
  if (refreshError) { $('#detail-dialog').close(); showNotice(refreshError.message, true); return; }
  const remaining = (data || []).filter((item) => Number(item.start_time.slice(0, 2)) <= activeSlotHour && Number(item.end_time.slice(0, 2)) > activeSlotHour);
  if (remaining.length) showBookingList(remaining, activeSlotHour); else $('#detail-dialog').close();
});
$('#close-detail').addEventListener('click', () => $('#detail-dialog').close());
$('#booking-cancel').addEventListener('click', () => $('#booking-dialog').close());
$('#booking-close').addEventListener('click', () => $('#booking-dialog').close());
$('#add-overlap-booking').addEventListener('click', () => { const day = $('#selected-date').value; const hour = activeSlotHour; $('#detail-dialog').close(); openBooking(day, hour); });

function shiftDate(amount) {
  const current = new Date(`${$('#selected-date').value}T12:00:00`);
  current.setDate(current.getDate() + amount);
  $('#selected-date').value = dateValue(current);
  loadSlots();
}

async function showScheduler() {
  loginPanel.classList.add('hidden'); setupPanel.classList.add('hidden'); scheduler.classList.remove('hidden'); $('#signout').classList.remove('hidden');
  await loadSlots();
}

async function loadSlots() {
  if (!supabase) return;
  const day = $('#selected-date').value;
  const { data, error } = await supabase.from('washnow_bookings').select('*').eq('booking_date', day).eq('vehicle_id', CURRENT_VEHICLE).eq('status', 'booked').order('start_time');
  if (error) return showNotice(error.message, true);
  renderSlots(data || [], day);
}

function renderSlots(bookings, day) {
  const grid = $('#slot-grid'); grid.replaceChildren();
  for (let hour = 8; hour < 20; hour++) {
    const active = bookings.filter((booking) => Number(booking.start_time.slice(0, 2)) <= hour && Number(booking.end_time.slice(0, 2)) > hour);
    const cell = document.createElement('button'); cell.type = 'button'; cell.className = `slot ${active.length ? 'slot-booked' : 'slot-free'}`;
    const label = document.createElement('span'); label.className = 'slot-time';
    label.textContent = timeText(hour);
    if (active.length) {
      cell.append(label);
      for (const booking of active) {
        const item = document.createElement('span'); item.className = 'slot-booking-item';
        const customer = document.createElement('strong'); customer.className = 'slot-customer'; customer.textContent = booking.customer_name;
        const wash = document.createElement('small'); wash.className = 'slot-wash'; wash.textContent = booking.wash_type;
        item.append(customer, wash); cell.append(item);
      }
      cell.setAttribute('aria-label', `${timeText(hour)}. ${active.length} booking${active.length === 1 ? '' : 's'}. Tap for details or add another.`);
      cell.addEventListener('click', () => showBookingList(active, hour));
    } else {
      const status = document.createElement('span'); status.className = 'slot-status'; status.textContent = 'Available · tap to book';
      cell.append(label, status);
      cell.setAttribute('aria-label', `Available at ${timeText(hour)}. Tap to book.`);
      cell.addEventListener('click', () => openBooking(day, hour));
    }
    grid.append(cell);
  }
}

function timeText(hour) {
  const h = hour % 24;
  const suffix = h < 12 ? 'AM' : 'PM';
  const display = h % 12 || 12;
  return `${display}:00 ${suffix}`;
}
function openBooking(day, hour) {
  activeSlotHour = hour;
  const form = $('#booking-form'); form.reset();
  form.elements.booking_date.value = day;
  form.elements.start_time.value = `${String(hour).padStart(2, '0')}:00`;
  $('#form-slot').textContent = `${new Date(`${day}T12:00:00`).toLocaleDateString([], {weekday:'long',month:'short',day:'numeric'})} · ${timeText(hour)} start`;
  const length = form.elements.duration_hours;
  length.querySelector('option[value="2"]').disabled = hour >= 19;
  length.value = '1';
  $('#booking-dialog').showModal();
}
function showBookingList(bookings, hour) {
  activeSlotHour = hour;
  $('#detail-time').textContent = timeText(hour);
  const list = $('#detail-bookings'); list.replaceChildren();
  for (const booking of bookings) {
    const item = document.createElement('article'); item.className = 'detail-booking';
    const name = document.createElement('h3'); name.textContent = booking.customer_name;
    const wash = document.createElement('p'); wash.textContent = booking.wash_type;
    const time = document.createElement('small'); time.textContent = `${timeText(Number(booking.start_time.slice(0, 2)))}–${timeText(Number(booking.end_time.slice(0, 2)))}`;
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'danger'; cancel.textContent = 'Cancel'; cancel.dataset.cancelId = booking.id;
    item.append(name, wash, time, cancel); list.append(item);
  }
  if (!$('#detail-dialog').open) $('#detail-dialog').showModal();
}

init().catch((error) => showNotice(error.message || 'Could not start scheduler.', true));
