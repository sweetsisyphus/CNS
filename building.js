// --- Building Screen Module ---
import { db, collection, addDoc, updateDoc, deleteDoc, onSnapshot, doc } from './firebase-init.js';

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

let currentBuildingCategory = 'All';
let buildingsCache = [];

export function getStoredBuildings() {
  return buildingsCache.length > 0 ? buildingsCache : (window.getStoredBuildingsLocal ? window.getStoredBuildingsLocal() : []);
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
export function getBuildingStatus(operatingHours) {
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

export function listenToBuildings() {
  const bldRef = collection(db, 'buildings');
  onSnapshot(bldRef, (snapshot) => {
    buildingsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    renderBuildingList();
  }, (err) => console.error('Ralat membaca koleksi buildings:', err));
}

// 3. RENDER KAD BUILDING (STRUKTUR HTML & BUTANG RESPONSIF TANPA BERTINDIH)
export function renderBuildingList() {
  const container = document.getElementById('building-list');
  if (!container) return;

  const searchInput = document.getElementById('building-search');
  const searchQuery = searchInput ? searchInput.value.toLowerCase().trim() : '';
  const buildings = getStoredBuildings();
  const isAdmin = localStorage.getItem('cns_is_admin') === 'true';

  const addBtn = document.getElementById('building-add-fab');
  if (addBtn) {
    if (isAdmin) addBtn.classList.remove('hidden');
    else addBtn.classList.add('hidden');
  }

  const filtered = buildings.filter(bld => {
    const matchesCategory = (currentBuildingCategory === 'All') || (bld.category && bld.category.toLowerCase() === currentBuildingCategory.toLowerCase());
    const matchesQuery = (bld.name && bld.name.toLowerCase().includes(searchQuery)) || 
                         (bld.desc && bld.desc.toLowerCase().includes(searchQuery));
    return matchesCategory && matchesQuery;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<p style="padding:16px; text-align:center; color:#64748b;">No buildings found.</p>`;
    return;
  }

  const now = new Date();
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const currentDayName = dayNames[now.getDay()];

  container.innerHTML = filtered.map(bld => {
    const defaultHours = {
      Monday: { open: "08:00", close: "22:00", breakStart: "13:00", breakEnd: "14:00" },
      Tuesday: { open: "08:00", close: "22:00", breakStart: "13:00", breakEnd: "14:00" },
      Wednesday: { open: "08:00", close: "22:00", breakStart: "13:00", breakEnd: "14:00" },
      Thursday: { open: "08:00", close: "22:00", breakStart: "13:00", breakEnd: "14:00" },
      Friday: { open: "08:00", close: "22:00", breakStart: "12:30", breakEnd: "14:30" },
      Saturday: { open: "09:00", close: "18:00" },
      Sunday: { open: "09:00", close: "18:00" }
    };

    const isNoStatus = !!bld.noStatus;
    const opHours = bld.operatingHours || defaultHours;
    const status = getBuildingStatus(opHours);
    const todaySched = opHours[currentDayName];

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
      const sched = opHours[day];
      if (!sched || sched.isClosed) return `<option>${day}: Closed</option>`;
      if (sched.is24Hours) return `<option>${day}: Open 24 Hours</option>`;
      let text = `${day}: ${formatTime12h(sched.open)} - ${formatTime12h(sched.close)}`;
      if (sched.breakStart && sched.breakEnd) {
        text += ` (Break: ${formatTime12h(sched.breakStart)} - ${formatTime12h(sched.breakEnd)})`;
      }
      return `<option>${text}</option>`;
    }).join('');

    return `
      <div class="m3-card" style="background:#e2e4ed; border-radius:18px; padding:12px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); display:flex; gap:12px; align-items:flex-start; width:100%; max-width:450px; box-sizing:border-box;">
        
        <!-- Thumbnail Gambar Belah Kiri -->
        <div class="card-thumb" style="width:84px; height:84px; min-width:84px; background:#3b4261; color:white; border-radius:14px; display:flex; align-items:center; justify-content:center; overflow:hidden; flex-shrink:0;">
          ${bld.imageUrl ? 
            `<img src="${bld.imageUrl}" alt="${bld.name}" style="width:100%; height:100%; object-fit:cover;">` : 
            `<span class="material-symbols-rounded" style="font-size:38px; color:#fff;">apartment</span>`
          }
        </div>

        <!-- Info & Aksi Bangunan -->
        <div style="flex:1; display:flex; flex-direction:column; gap:8px; min-width:0;">
          
          <!-- Baris Atas: Tajuk & Lencana Status/Kategori -->
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
            <div style="min-width:0; flex:1;">
              <h3 style="margin:0; font-size:15px; font-weight:700; color:#1a1c2e; word-break:break-word;">${bld.name}</h3>
              ${bld.desc ? `<p style="margin:2px 0 0 0; font-size:11px; color:#475569; word-break:break-word; line-height:1.3;">${bld.desc}</p>` : ''}
            </div>
            <div style="display:flex; flex-direction:column; align-items:flex-end; gap:4px; flex-shrink:0;">
              <span style="background:#4b5373; color:#fff; padding:3px 8px; border-radius:8px; font-size:10px; font-weight:600; white-space:nowrap;">
                ${bld.category || 'Other'}
              </span>
              ${!isNoStatus ? `
                <span style="color:${status.color}; background:${status.color}18; padding:2px 6px; border-radius:6px; font-size:10px; font-weight:700; white-space:nowrap;">
                  ● ${status.text}
                </span>
              ` : ''}
            </div>
          </div>

          <!-- Masa Operasi & Break Time -->
          ${!isNoStatus ? `
            <div style="background:#f1f5f9; padding:6px 8px; border-radius:8px; font-size:10.5px; color:#334155;">
              <div style="display:flex; flex-direction:column; gap:2px;">
                <div><strong>Operating:</strong> ${operatingTimeDisplay}</div>
                ${breakTimeDisplay ? `<div style="color:#d97706;"><strong>Break:</strong> ${breakTimeDisplay}</div>` : ''}
              </div>
              <div style="margin-top:4px; padding-top:4px; border-top:1px dashed #cbd5e1;">
                <select style="width:100%; border:none; background:transparent; font-size:10px; color:#475569; outline:none; cursor:pointer;">
                  <option value="">-- Weekly Schedule --</option>
                  ${weeklyScheduleOptions}
                </select>
              </div>
            </div>
          ` : ''}

          <!-- Baris Bawah: Butang Aksi (Tersusun Rapi) -->
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:2px;">
            <div style="display:flex; gap:6px; align-items:center;">
              ${isAdmin ? `
                <button onclick="openBuildingModal(event, '${bld.id}')" title="Edit Building" style="background:#fff; border:none; width:30px; height:30px; border-radius:50%; display:flex; align-items:center; justify-content:center; cursor:pointer; box-shadow:0 1px 3px rgba(0,0,0,0.12); color:#2563eb;">
                  <span class="material-symbols-rounded" style="font-size:16px;">edit</span>
                </button>
                <button onclick="deleteBuilding('${bld.id}')" title="Delete Building" style="background:#fff; border:none; width:30px; height:30px; border-radius:50%; display:flex; align-items:center; justify-content:center; cursor:pointer; box-shadow:0 1px 3px rgba(0,0,0,0.12); color:#dc2626;">
                  <span class="material-symbols-rounded" style="font-size:16px;">delete</span>
                </button>
              ` : ''}
            </div>
            <button onclick="switchToMapAndFly('${bld.id}')" style="background:#002868; color:#ffffff; border:none; padding:6px 12px; border-radius:14px; font-size:10px; font-weight:700; cursor:pointer; box-shadow:0 2px 4px rgba(0,0,0,0.12); white-space:nowrap; margin-left:auto;">
              View on map
            </button>
          </div>

        </div>

      </div>
    `;
  }).join('');
}

// 4. BUKA MODAL BUILDING
export function openBuildingModal(event = null, editId = null) {
  if (event && event.stopPropagation) {
    event.stopPropagation();
  }

  const modal = document.getElementById('building-modal');
  if (!modal) return;

  document.getElementById('bld-modal-edit-id').value = editId || '';
  document.getElementById('bld-modal-image-data').value = '';
  document.getElementById('bld-modal-image-file').value = '';

  const previewContainer = document.getElementById('bld-image-preview-container');
  const previewImg = document.getElementById('bld-image-preview');
  if (previewContainer) previewContainer.style.display = 'none';

  const latInput = document.getElementById('bld-modal-lat');
  const lngInput = document.getElementById('bld-modal-lng');
  const noStatusCheckbox = document.getElementById('bld-no-status');

  if (editId) {
    const buildings = getStoredBuildings();
    const bld = buildings.find(b => b.id === editId);
    if (bld) {
      document.getElementById('bld-modal-name').value = bld.name || '';
      document.getElementById('bld-modal-desc').value = bld.desc || '';
      document.getElementById('bld-modal-category').value = bld.category || '';
      if (latInput) latInput.value = bld.lat || '';
      if (lngInput) lngInput.value = bld.lng || '';
      if (noStatusCheckbox) noStatusCheckbox.checked = !!bld.noStatus;

      if (bld.imageUrl) {
        document.getElementById('bld-modal-image-data').value = bld.imageUrl;
        if (previewImg && previewContainer) {
          previewImg.src = bld.imageUrl;
          previewContainer.style.display = 'flex';
        }
      }

      DAYS.forEach(day => {
        const sched = bld.operatingHours ? bld.operatingHours[day] : null;
        document.getElementById(`bld-247-${day}`).checked = sched ? !!sched.is24Hours : false;
        document.getElementById(`bld-closed-${day}`).checked = sched ? !!sched.isClosed : false;
        document.getElementById(`bld-open-${day}`).value = sched?.open || '08:00';
        document.getElementById(`bld-close-${day}`).value = sched?.close || '22:00';
        document.getElementById(`bld-bstart-${day}`).value = sched?.breakStart || '';
        document.getElementById(`bld-bend-${day}`).value = sched?.breakEnd || '';
      });
    }
  } else {
    document.getElementById('bld-modal-name').value = '';
    document.getElementById('bld-modal-desc').value = '';
    document.getElementById('bld-modal-category').value = '';
    if (latInput) latInput.value = '';
    if (lngInput) lngInput.value = '';
    if (noStatusCheckbox) noStatusCheckbox.checked = false;

    DAYS.forEach(day => {
      document.getElementById(`bld-247-${day}`).checked = false;
      document.getElementById(`bld-closed-${day}`).checked = false;
      document.getElementById(`bld-open-${day}`).value = (day === 'Saturday' || day === 'Sunday') ? '09:00' : '08:00';
      document.getElementById(`bld-close-${day}`).value = (day === 'Saturday' || day === 'Sunday') ? '18:00' : '22:00';
      document.getElementById(`bld-bstart-${day}`).value = day === 'Friday' ? '12:30' : (day === 'Saturday' || day === 'Sunday' ? '' : '13:00');
      document.getElementById(`bld-bend-${day}`).value = day === 'Friday' ? '14:30' : (day === 'Saturday' || day === 'Sunday' ? '' : '14:00');
    });
  }

  modal.classList.remove('hidden');
}

export function closeBuildingModal() {
  const modal = document.getElementById('building-modal');
  if (modal) modal.classList.add('hidden');
}

// 5. SIMPAN BUILDING KE FIRESTORE
export async function saveBuildingFromModal() {
  const saveBtn = document.getElementById('bld-save-btn');
  if (saveBtn) {
    saveBtn.innerText = 'Saving...';
    saveBtn.disabled = true;
  }

  try {
    const name = document.getElementById('bld-modal-name').value.trim();
    const desc = document.getElementById('bld-modal-desc').value.trim();
    const category = document.getElementById('bld-modal-category').value.trim();
    const imageUrl = document.getElementById('bld-modal-image-data').value;
    const latVal = document.getElementById('bld-modal-lat')?.value;
    const lngVal = document.getElementById('bld-modal-lng')?.value;
    const noStatus = document.getElementById('bld-no-status')?.checked || false;

    if (!name) {
      alert("Sila masukkan nama bangunan!");
      return;
    }

    const operatingHours = {};
    DAYS.forEach(day => {
      const is24Hours = document.getElementById(`bld-247-${day}`)?.checked || false;
      const isClosed = document.getElementById(`bld-closed-${day}`)?.checked || false;
      const open = document.getElementById(`bld-open-${day}`)?.value || "";
      const close = document.getElementById(`bld-close-${day}`)?.value || "";
      const breakStart = document.getElementById(`bld-bstart-${day}`)?.value || "";
      const breakEnd = document.getElementById(`bld-bend-${day}`)?.value || "";

      operatingHours[day] = { is24Hours, isClosed, open, close, breakStart, breakEnd };
    });

    const data = { 
      name, 
      desc: desc || '',
      category: category || 'Other',
      imageUrl: imageUrl || '',
      lat: latVal ? parseFloat(latVal) : null,
      lng: lngVal ? parseFloat(lngVal) : null,
      noStatus,
      operatingHours,
      updatedAt: new Date()
    };

    const editId = document.getElementById('bld-modal-edit-id')?.value;
    if (editId) {
      await updateDoc(doc(db, 'buildings', editId), data);
    } else {
      await addDoc(collection(db, 'buildings'), data);
    }

    closeBuildingModal();
    renderBuildingList();
  } catch (error) {
    console.error("Ralat simpan bangunan:", error);
    alert("Gagal menyimpan data: " + error.message);
  } finally {
    if (saveBtn) {
      saveBtn.innerText = 'Save';
      saveBtn.disabled = false;
    }
  }
}

export async function deleteBuilding(id) {
  if (!confirm("Are you sure you want to delete this building?")) return;
  try {
    await deleteDoc(doc(db, 'buildings', id));
  } catch (err) {
    alert("Gagal memadam bangunan: " + err.message);
  }
}

function switchToMapAndFly(bldId) {
  const mapNavBtn = document.querySelector('.nav-item[data-target="screen-map"]');
  if (mapNavBtn) mapNavBtn.click();
  setTimeout(() => {
    if (window.flyToBuilding) window.flyToBuilding(bldId);
  }, 300);
}

// 6. INITIALIZATION & EVENT LISTENERS
document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('building-search');
  if (searchInput) searchInput.addEventListener('input', renderBuildingList);

  const filterRow = document.getElementById('building-filter-row');
  if (filterRow) {
    filterRow.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-btn');
      if (!btn) return;
      filterRow.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentBuildingCategory = btn.dataset.category;
      renderBuildingList();
    });
  }

  const imageInput = document.getElementById('bld-modal-image-file');
  if (imageInput) {
    imageInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (file) {
        try {
          const compressedBase64 = await compressImage(file, 400, 400, 0.7);
          document.getElementById('bld-modal-image-data').value = compressedBase64;
          
          const previewImg = document.getElementById('bld-image-preview');
          const previewContainer = document.getElementById('bld-image-preview-container');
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

  listenToBuildings();
});

setInterval(() => {
  renderBuildingList();
}, 60000);

// Global Exposure
window.getBuildingStatus = getBuildingStatus;
window.renderBuildingList = renderBuildingList;
window.getStoredBuildings = getStoredBuildings;
window.deleteBuilding = deleteBuilding;
window.saveBuildingFromModal = saveBuildingFromModal;
window.openBuildingModal = openBuildingModal;
window.closeBuildingModal = closeBuildingModal;
window.switchToMapAndFly = switchToMapAndFly;