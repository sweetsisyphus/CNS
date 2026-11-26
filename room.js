// --- Room Screen Module (Firestore & Real-Time Operating Hours) ---
import { db, collection, doc, addDoc, updateDoc, deleteDoc, onSnapshot } from './firebase-init.js';

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

let roomsCache = [];
let seededRooms = false;

export function getStoredRooms() {
  return roomsCache;
}

// 1. FUNGSI PEMAMPATAN GAMBAR
function compressImage(file, maxWidth = 400, maxHeight = 400, quality = 0.7) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        const compressedBase64 = canvas.toDataURL('image/jpeg', quality);
        resolve(compressedBase64);
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
}

// 2. KIRA STATUS REAL-TIME (OPEN / CLOSED / BREAK / 24 HOURS)
export function getRoomStatus(operatingHours) {
  if (!operatingHours) {
    return { isOpen: false, text: "Closed", color: "#dc2626", detail: "No schedule set" };
  }

  const now = new Date();
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const currentDayName = dayNames[now.getDay()];
  const todaySchedule = operatingHours[currentDayName];

  if (!todaySchedule) {
    return { isOpen: false, text: "Closed", color: "#dc2626", detail: "No schedule" };
  }

  if (todaySchedule.is24Hours) {
    return { isOpen: true, text: "Open 24 Hours", color: "#16a34a", detail: "Open 24/7" };
  }

  if (todaySchedule.isClosed) {
    return { isOpen: false, text: "Closed", color: "#dc2626", detail: "Closed Today" };
  }

  const timeToMins = (timeStr) => {
    if (!timeStr) return null;
    const [h, m] = timeStr.split(':').map(Number);
    return h * 60 + m;
  };

  const currentMins = now.getHours() * 60 + now.getMinutes();
  const openMins = timeToMins(todaySchedule.open);
  const closeMins = timeToMins(todaySchedule.close);
  const breakStartMins = timeToMins(todaySchedule.breakStart);
  const breakEndMins = timeToMins(todaySchedule.breakEnd);

  if (breakStartMins !== null && breakEndMins !== null && breakStartMins < breakEndMins) {
    if (currentMins >= breakStartMins && currentMins < breakEndMins) {
      return { 
        isOpen: false, 
        text: "Closed (Break)", 
        color: "#d97706", 
        detail: `Break until ${formatTime12h(todaySchedule.breakEnd)}` 
      };
    }
  }

  if (openMins !== null && closeMins !== null) {
    if (currentMins >= openMins && currentMins < closeMins) {
      return { 
        isOpen: true, 
        text: "Open", 
        color: "#16a34a", 
        detail: `Closes at ${formatTime12h(todaySchedule.close)}` 
      };
    }
  }

  return { 
    isOpen: false, 
    text: "Closed", 
    color: "#dc2626", 
    detail: openMins !== null ? `Opens at ${formatTime12h(todaySchedule.open)}` : "Closed" 
  };
}

export function formatTime12h(timeStr) {
  if (!timeStr) return '';
  let [h, m] = timeStr.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m < 10 ? '0' : ''}${m} ${ampm}`;
}

export function listenToRooms() {
  const roomsRef = collection(db, 'rooms');
  onSnapshot(roomsRef, (snapshot) => {
    roomsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

    if (roomsCache.length === 0 && !seededRooms) {
      seededRooms = true;
      if (window.defaultRooms) {
        window.defaultRooms.forEach(r => addDoc(collection(db, 'rooms'), r));
      }
    }

    renderRoomList();
  }, (err) => console.error('Ralat mendengar koleksi rooms:', err));
}

let activeRoomCategory = 'All';

// 3. RENDER KAD ROOM
export function renderRoomList() {
  const container = document.getElementById('room-list');
  if (!container) return;

  const searchInput = document.getElementById('room-search');
  const searchQuery = searchInput ? searchInput.value.toLowerCase().trim() : '';
  const rooms = getStoredRooms();
  const isAdmin = localStorage.getItem('cns_is_admin') === 'true';

  const addBtn = document.getElementById('room-add-fab');
  if (addBtn) {
    if (isAdmin) addBtn.classList.remove('hidden');
    else addBtn.classList.add('hidden');
  }

  const filtered = rooms.filter(room => {
    const matchesCategory = (activeRoomCategory === 'All') || (room.category && room.category.toLowerCase() === activeRoomCategory.toLowerCase());
    const matchesQuery = (room.name && room.name.toLowerCase().includes(searchQuery)) ||
                         (room.desc && room.desc.toLowerCase().includes(searchQuery)) ||
                         (room.building && room.building.toLowerCase().includes(searchQuery));
    return matchesCategory && matchesQuery;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<p style="padding:16px; text-align:center; color:#64748b;">No rooms found.</p>`;
    return;
  }

  const now = new Date();
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const currentDayName = dayNames[now.getDay()];

  container.innerHTML = filtered.map(room => {
    const isNoStatus = !!room.noStatus;
    const status = getRoomStatus(room.operatingHours);
    const todaySched = room.operatingHours ? room.operatingHours[currentDayName] : null;

    let operatingTimeDisplay = "Closed Today";
    let breakTimeDisplay = "";

    if (todaySched) {
      if (todaySched.is24Hours) {
        operatingTimeDisplay = "Open 24 Hours";
      } else if (!todaySched.isClosed && todaySched.open && todaySched.close) {
        operatingTimeDisplay = `${formatTime12h(todaySched.open)} - ${formatTime12h(todaySched.close)}`;
      }

      if (!todaySched.isClosed && !todaySched.is24Hours && todaySched.breakStart && todaySched.breakEnd) {
        breakTimeDisplay = `${formatTime12h(todaySched.breakStart)} - ${formatTime12h(todaySched.breakEnd)}`;
      }
    }

    const weeklyScheduleOptions = DAYS.map(day => {
      const sched = room.operatingHours ? room.operatingHours[day] : null;
      if (!sched || sched.isClosed) return `<option>${day}: Closed</option>`;
      if (sched.is24Hours) return `<option>${day}: Open 24 Hours</option>`;
      let text = `${day}: ${formatTime12h(sched.open)} - ${formatTime12h(sched.close)}`;
      if (sched.breakStart && sched.breakEnd) {
        text += ` (Break: ${formatTime12h(sched.breakStart)} - ${formatTime12h(sched.breakEnd)})`;
      }
      return `<option>${text}</option>`;
    }).join('');

    return `
      <div class="m3-card" style="margin-bottom:16px; background:#e2e4ed; border-radius:20px; padding:12px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); display:flex; gap:10px; align-items:stretch; width:100%; box-sizing:border-box;">
        
        <!-- Lajur 1: Gambar Belah Kiri -->
        <div class="card-thumb" style="width:90px; min-width:90px; height:auto; align-self:stretch; background:#3b4261; color:white; border-radius:16px; display:flex; align-items:center; justify-content:center; overflow:hidden; flex-shrink:0;">
          ${room.imageUrl ? 
            `<img src="${room.imageUrl}" alt="${room.name}" style="width:100%; height:100%; object-fit:cover;">` : 
            `<span class="material-symbols-rounded" style="font-size:38px; color:#fff;">meeting_room</span>`
          }
        </div>

        <!-- Lajur 2: Info Bilik & Masa Operasi Tengah -->
        <div style="flex:1; display:flex; flex-direction:column; justify-content:space-between; min-width:0;">
          <div>
            ${room.building ? `<div style="font-size:10px; font-weight:700; color:#64748b; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:2px; word-break:break-word;">${room.building}</div>` : ''}
            <h3 style="margin:0 0 4px 0; font-size:15px; font-weight:700; color:#1a1c2e; word-break:break-word;">${room.name}</h3>
            ${room.desc ? `<p style="margin:0 0 4px 0; font-size:11px; color:#475569; word-break:break-word; line-height:1.3;">${room.desc}</p>` : ''}
            ${room.capacity ? `<p style="margin:0 0 4px 0; font-size:11px; color:#424463; font-weight:600;">Kapasiti: ${room.capacity} orang</p>` : ''}
          </div>

          <!-- Masa Operasi & Break Time Kemas (Hanya Dipaparkan Jika Bukan No Status) -->
          ${!isNoStatus ? `
            <div style="background:#f1f5f9; padding:6px 8px; border-radius:10px; font-size:10.5px; color:#334155; margin-top:4px;">
              <div style="display:flex; flex-direction:column; gap:2px;">
                <div><strong>Operating Hours:</strong> ${operatingTimeDisplay}</div>
                ${breakTimeDisplay ? `<div style="color:#d97706;"><strong>Break Time:</strong> ${breakTimeDisplay}</div>` : ''}
              </div>

              <div style="margin-top:4px; padding-top:4px; border-top:1px dashed #cbd5e1;">
                <select style="width:100%; border:none; background:transparent; font-size:10px; color:#475569; outline:none; cursor:pointer; font-weight:500;">
                  <option value="">-- Weekly Schedule --</option>
                  ${weeklyScheduleOptions}
                </select>
              </div>
            </div>
          ` : ''}
        </div>

        <!-- Lajur 3: Lencana (Atas) & Butang Aksi (Bawah) -->
        <div style="display:flex; flex-direction:column; justify-content:space-between; align-items:flex-end; gap:8px; flex-shrink:0;">
          
          <!-- Lencana Kategori & Status -->
          <div style="display:flex; flex-direction:column; align-items:flex-end; gap:4px;">
            <span style="background:#4b5373; color:#fff; padding:3px 7px; border-radius:8px; font-size:9.5px; font-weight:600;">
              ${room.category || 'General'}
            </span>
            ${!isNoStatus ? `
              <span style="color:${status.color}; background:${status.color}18; padding:3px 7px; border-radius:6px; font-size:9.5px; font-weight:700; white-space:nowrap;">
                ● ${status.text}
              </span>
            ` : ''}
          </div>

          <!-- Container Butang Aksi Kanan Bawah -->
          <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px; margin-top:auto;">
            ${isAdmin ? `
              <div style="display:flex; gap:4px; align-items:center;">
                <button onclick="openRoomModal(event, '${room.id}')" title="Edit Room" style="background:#fff; border:none; width:28px; height:28px; border-radius:50%; display:flex; align-items:center; justify-content:center; cursor:pointer; box-shadow:0 1px 4px rgba(0,0,0,0.1); color:#2563eb;">
                  <span class="material-symbols-rounded" style="font-size:15px;">edit</span>
                </button>
                <button onclick="deleteRoom('${room.id}')" title="Delete Room" style="background:#fff; border:none; width:28px; height:28px; border-radius:50%; display:flex; align-items:center; justify-content:center; cursor:pointer; box-shadow:0 1px 4px rgba(0,0,0,0.1); color:#dc2626;">
                  <span class="material-symbols-rounded" style="font-size:15px;">delete</span>
                </button>
              </div>
            ` : ''}

            <button onclick="viewRoomOnMap('${room.id}')" style="background:#002868; color:#ffffff; border:none; padding:6px 10px; border-radius:16px; font-size:9.5px; font-weight:700; cursor:pointer; box-shadow:0 2px 4px rgba(0,0,0,0.12); display:inline-flex; align-items:center; justify-content:center; white-space:nowrap;">
              View on map
            </button>
          </div>

        </div>

      </div>
    `;
  }).join('');
}

// 4. BUKA MODAL ROOM
export function openRoomModal(event = null, editId = null) {
  if (event && event.stopPropagation) {
    event.stopPropagation();
  }

  const genericAddModal = document.getElementById('admin-add-modal');
  if (genericAddModal) genericAddModal.classList.add('hidden');

  const modal = document.getElementById('room-modal');
  if (!modal) return;

  document.getElementById('room-modal-edit-id').value = editId || '';
  document.getElementById('room-modal-image-data').value = '';
  document.getElementById('room-modal-image-file').value = '';

  const previewContainer = document.getElementById('room-image-preview-container');
  const previewImg = document.getElementById('room-image-preview');
  if (previewContainer) previewContainer.style.display = 'none';

  const buildingInput = document.getElementById('room-modal-building');
  const capacityInput = document.getElementById('room-modal-capacity');
  const latInput = document.getElementById('room-modal-lat');
  const lngInput = document.getElementById('room-modal-lng');
  const noStatusCheckbox = document.getElementById('room-no-status');

  if (editId) {
    const room = roomsCache.find(r => r.id === editId);
    if (room) {
      if (buildingInput) buildingInput.value = room.building || '';
      document.getElementById('room-modal-name').value = room.name || '';
      document.getElementById('room-modal-desc').value = room.desc || '';
      document.getElementById('room-modal-category').value = room.category || '';
      if (capacityInput) capacityInput.value = room.capacity || '';
      if (latInput) latInput.value = room.lat || '';
      if (lngInput) lngInput.value = room.lng || '';
      if (noStatusCheckbox) noStatusCheckbox.checked = !!room.noStatus;

      if (room.imageUrl) {
        document.getElementById('room-modal-image-data').value = room.imageUrl;
        if (previewImg && previewContainer) {
          previewImg.src = room.imageUrl;
          previewContainer.style.display = 'flex';
        }
      }

      DAYS.forEach(day => {
        const sched = room.operatingHours ? room.operatingHours[day] : null;
        document.getElementById(`room-247-${day}`).checked = sched ? !!sched.is24Hours : false;
        document.getElementById(`room-closed-${day}`).checked = sched ? !!sched.isClosed : false;
        document.getElementById(`room-open-${day}`).value = sched?.open || '08:00';
        document.getElementById(`room-close-${day}`).value = sched?.close || '22:00';
        document.getElementById(`room-bstart-${day}`).value = sched?.breakStart || '';
        document.getElementById(`room-bend-${day}`).value = sched?.breakEnd || '';
      });
    }
  } else {
    if (buildingInput) buildingInput.value = '';
    document.getElementById('room-modal-name').value = '';
    document.getElementById('room-modal-desc').value = '';
    document.getElementById('room-modal-category').value = '';
    if (capacityInput) capacityInput.value = '';
    if (latInput) latInput.value = '';
    if (lngInput) lngInput.value = '';
    if (noStatusCheckbox) noStatusCheckbox.checked = false;

    DAYS.forEach(day => {
      document.getElementById(`room-247-${day}`).checked = false;
      document.getElementById(`room-closed-${day}`).checked = false;
      document.getElementById(`room-open-${day}`).value = (day === 'Saturday' || day === 'Sunday') ? '09:00' : '08:00';
      document.getElementById(`room-close-${day}`).value = (day === 'Saturday' || day === 'Sunday') ? '18:00' : '22:00';
      document.getElementById(`room-bstart-${day}`).value = day === 'Friday' ? '12:30' : (day === 'Saturday' || day === 'Sunday' ? '' : '13:00');
      document.getElementById(`room-bend-${day}`).value = day === 'Friday' ? '14:30' : (day === 'Saturday' || day === 'Sunday' ? '' : '14:00');
    });
  }

  modal.classList.remove('hidden');
}

export function closeRoomModal() {
  const modal = document.getElementById('room-modal');
  if (modal) modal.classList.add('hidden');
}

// 5. SIMPAN KE FIRESTORE
export async function saveRoomFromModal() {
  const saveBtn = document.getElementById('room-save-btn');
  if (saveBtn) {
    saveBtn.innerText = 'Saving...';
    saveBtn.disabled = true;
  }

  try {
    const building = document.getElementById('room-modal-building')?.value.trim() || '';
    const name = document.getElementById('room-modal-name').value.trim();
    const desc = document.getElementById('room-modal-desc').value.trim();
    const category = document.getElementById('room-modal-category').value.trim();
    const capacity = document.getElementById('room-modal-capacity')?.value.trim() || '';
    const imageUrl = document.getElementById('room-modal-image-data').value;
    const latVal = document.getElementById('room-modal-lat')?.value;
    const lngVal = document.getElementById('room-modal-lng')?.value;
    const noStatus = document.getElementById('room-no-status')?.checked || false;

    if (!name) {
      alert("Sila masukkan nama bilik!");
      return;
    }

    const operatingHours = {};
    DAYS.forEach(day => {
      const is24Hours = document.getElementById(`room-247-${day}`)?.checked || false;
      const isClosed = document.getElementById(`room-closed-${day}`)?.checked || false;
      const open = document.getElementById(`room-open-${day}`)?.value || "";
      const close = document.getElementById(`room-close-${day}`)?.value || "";
      const breakStart = document.getElementById(`room-bstart-${day}`)?.value || "";
      const breakEnd = document.getElementById(`room-bend-${day}`)?.value || "";

      operatingHours[day] = { is24Hours, isClosed, open, close, breakStart, breakEnd };
    });

    const data = { 
      building,
      name, 
      desc: desc || '',
      category: category || 'General',
      capacity: capacity || '',
      imageUrl: imageUrl || '',
      lat: latVal ? parseFloat(latVal) : null,
      lng: lngVal ? parseFloat(lngVal) : null,
      noStatus,
      operatingHours,
      updatedAt: new Date()
    };

    const editId = document.getElementById('room-modal-edit-id')?.value;
    if (editId) {
      await updateDoc(doc(db, 'rooms', editId), data);
    } else {
      await addDoc(collection(db, 'rooms'), data);
    }

    closeRoomModal();
    renderRoomList();
  } catch (error) {
    console.error("Ralat simpan bilik:", error);
    alert("Gagal menyimpan data: " + error.message);
  } finally {
    if (saveBtn) {
      saveBtn.innerText = 'Save';
      saveBtn.disabled = false;
    }
  }
}

export async function deleteRoom(id) {
  if (!confirm("Adakah anda pasti mahu memadam bilik ini?")) return;
  try {
    await deleteDoc(doc(db, 'rooms', id));
  } catch (err) {
    alert("Gagal memadam bilik: " + err.message);
  }
}

export function viewRoomOnMap(roomId) {
  const room = roomsCache.find(r => r.id === roomId);
  if (!room) return;
  if (window.showFacilityOnMap) {
    window.showFacilityOnMap(room);
  } else {
    alert("Modul peta belum sedia.");
  }
}

// 6. EVENT LISTENER MUAT NAIK GAMBAR & AKSI
document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('room-search');
  if (searchInput) searchInput.addEventListener('input', renderRoomList);

  const filterBtns = document.querySelectorAll('#room-filter-row .filter-btn');
  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      filterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeRoomCategory = btn.dataset.category;
      renderRoomList();
    });
  });

  const imageInput = document.getElementById('room-modal-image-file');
  if (imageInput) {
    imageInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (file) {
        try {
          const compressedBase64 = await compressImage(file, 400, 400, 0.7);
          document.getElementById('room-modal-image-data').value = compressedBase64;
          
          const previewImg = document.getElementById('room-image-preview');
          const previewContainer = document.getElementById('room-image-preview-container');
          if (previewImg && previewContainer) {
            previewImg.src = compressedBase64;
            previewContainer.style.display = 'flex';
          }
        } catch (err) {
          console.error("Ralat memampatkan gambar:", err);
          alert("Gagal memproses gambar!");
        }
      }
    });
  }

  listenToRooms();
});

setInterval(() => {
  renderRoomList();
}, 60000);

window.getRoomStatus = getRoomStatus;
window.renderRoomList = renderRoomList;
window.getStoredRooms = getStoredRooms;
window.deleteRoom = deleteRoom;
window.saveRoomFromModal = saveRoomFromModal;
window.openRoomModal = openRoomModal;
window.closeRoomModal = closeRoomModal;
window.viewRoomOnMap = viewRoomOnMap;