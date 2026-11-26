// --- Login & Admin Access Control Module ---
function checkIsAdmin() {
  return localStorage.getItem('cns_is_admin') === 'true';
}

function setIsAdmin(val) {
  localStorage.setItem('cns_is_admin', val ? 'true' : 'false');
  updateAdminUI();
  if (window.renderBuildingList) window.renderBuildingList();
  if (window.renderRoomList) window.renderRoomList();
  if (window.renderFacilitiesList) window.renderFacilitiesList();
}

function setupNavigation() {
  const navItems = document.querySelectorAll('.nav-item');
  const screens = document.querySelectorAll('.screen');

  // Dapatkan skrin yang disimpan dalam localStorage (jika tiada, lalai ke 'screen-building')
  const savedScreen = localStorage.getItem('cns_active_screen') || 'screen-building';

  // Fungsi untuk menukar skrin dan mengemaskini paparan
  function activateScreen(targetId) {
    screens.forEach(s => {
      if (s.id === targetId) {
        s.classList.add('active');
      } else {
        s.classList.remove('active');
      }
    });

    navItems.forEach(n => {
      let nTarget = n.dataset.target;
      if (n.id === 'nav-auth-item') {
        nTarget = checkIsAdmin() ? 'screen-logout' : 'screen-login';
      }

      if (nTarget === targetId) {
        n.classList.add('active');
      } else {
        n.classList.remove('active');
      }
    });

    // Simpan ID skrin terkini ke dalam localStorage
    localStorage.setItem('cns_active_screen', targetId);

    // Fix render Leaflet map apabila berada di skrin peta
    if (targetId === 'screen-map') {
      setTimeout(() => {
        if (window.map) {
          window.map.invalidateSize();
        }
      }, 250);
    }
  }

  // Muat skrin terakhir yang disimpan sebaik sahaja halaman selesai dibuka
  activateScreen(savedScreen);

  navItems.forEach(item => {
    item.addEventListener('click', () => {
      let targetId = item.dataset.target;

      if (item.id === 'nav-auth-item') {
        targetId = checkIsAdmin() ? 'screen-logout' : 'screen-login';
      }

      activateScreen(targetId);
    });
  });
}

function updateAdminUI() {
  const isAdmin = checkIsAdmin();
  const authLabel = document.getElementById('nav-auth-label');
  const adminAddBldBtn = document.getElementById('admin-add-building-btn');
  const adminAddRoomBtn = document.getElementById('admin-add-room-btn');
  const adminAddFacBtn = document.getElementById('admin-add-facilities-btn');

  if (authLabel) authLabel.innerText = isAdmin ? 'Log Out' : 'Log in';
  
  if (adminAddBldBtn) adminAddBldBtn.classList.toggle('hidden', !isAdmin);
  if (adminAddRoomBtn) adminAddRoomBtn.classList.toggle('hidden', !isAdmin);
  if (adminAddFacBtn) adminAddFacBtn.classList.toggle('hidden', !isAdmin);
}

function setupAuthentication() {
  const submitBtn = document.getElementById('login-submit-btn');
  const userField = document.getElementById('login-username');
  const passField = document.getElementById('login-password');
  const errorMsg = document.getElementById('login-error');

  if (!submitBtn) return;

  submitBtn.addEventListener('click', () => {
    const username = userField.value.trim();
    const password = passField.value.trim();

    if (username === 'admin' && password === '123456') {
      setIsAdmin(true);
      errorMsg.classList.add('hidden');
      const authNavItem = document.getElementById('nav-auth-item');
      if (authNavItem) authNavItem.click();
    } else {
      errorMsg.classList.remove('hidden');
    }
  });
}

function setupAdminModal() {
  const modal = document.getElementById('admin-add-modal');
  const modalTitle = document.getElementById('admin-modal-title');
  const entryTypeInput = document.getElementById('admin-entry-type');
  const coordsFields = document.getElementById('bld-coords-fields');
  const form = document.getElementById('admin-add-form');

  if (!modal || !form) return;

  document.getElementById('admin-add-building-btn')?.addEventListener('click', () => {
    modalTitle.innerText = 'Add Building';
    entryTypeInput.value = 'building';
    coordsFields.classList.remove('hidden');
    modal.classList.remove('hidden');
  });

  document.getElementById('admin-add-room-btn')?.addEventListener('click', () => {
    modalTitle.innerText = 'Add Room';
    entryTypeInput.value = 'room';
    coordsFields.classList.add('hidden');
    modal.classList.remove('hidden');
  });

  document.getElementById('admin-add-facilities-btn')?.addEventListener('click', () => {
    modalTitle.innerText = 'Add Facilities';
    entryTypeInput.value = 'facilities';
    coordsFields.classList.add('hidden');
    modal.classList.remove('hidden');
  });

  document.getElementById('close-admin-modal')?.addEventListener('click', () => {
    modal.classList.add('hidden');
    form.reset();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = entryTypeInput.value;
    const name = document.getElementById('entry-name').value;
    const desc = document.getElementById('entry-desc').value;
    const category = document.getElementById('entry-category').value;

    if (type === 'building') {
      const lat = parseFloat(document.getElementById('entry-lat').value) || 3.1390;
      const lng = parseFloat(document.getElementById('entry-lng').value) || 101.6869;
      await window.addBuildingDoc({ name, category, desc, lat, lng });
    } else if (type === 'room') {
      await window.addRoomDoc({ name, building: 'Main Campus', category, desc });
    } else if (type === 'facilities') {
      await window.addFacilityDoc({ name, building: 'Main Campus', category, desc });
    }

    modal.classList.add('hidden');
    form.reset();
  });
}

function openGenericEditModal(type, id) {
  const modal = document.getElementById('admin-edit-modal');
  const title = document.getElementById('admin-edit-title');
  const coordsGroup = document.getElementById('edit-bld-coords');
  
  document.getElementById('edit-entry-id').value = id;
  document.getElementById('edit-entry-type').value = type;

  let item = null;
  if (type === 'building') {
    item = (window.getStoredBuildings ? window.getStoredBuildings() : []).find(b => b.id === id);
    coordsGroup.classList.remove('hidden');
    if (item) {
      document.getElementById('edit-entry-lat').value = item.lat || 3.1390;
      document.getElementById('edit-entry-lng').value = item.lng || 101.6869;
    }
  } else if (type === 'room') {
    item = (window.getStoredRooms ? window.getStoredRooms() : []).find(r => r.id === id);
    coordsGroup.classList.add('hidden');
  } else if (type === 'facilities') {
    item = (window.getStoredFacilities ? window.getStoredFacilities() : []).find(f => f.id === id);
    coordsGroup.classList.add('hidden');
  }

  if (!item) return;

  title.innerText = `Edit ${type.charAt(0).toUpperCase() + type.slice(1)}`;
  document.getElementById('edit-entry-name').value = item.name;
  document.getElementById('edit-entry-desc').value = item.desc;
  document.getElementById('edit-entry-category').value = item.category;

  modal.classList.remove('hidden');
}

function setupEditModal() {
  const modal = document.getElementById('admin-edit-modal');
  const closeBtn = document.getElementById('close-edit-modal');
  const form = document.getElementById('admin-edit-form');

  if (!modal || !form) return;

  closeBtn.addEventListener('click', () => modal.classList.add('hidden'));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = document.getElementById('edit-entry-type').value;
    const id = document.getElementById('edit-entry-id').value;
    const name = document.getElementById('edit-entry-name').value;
    const desc = document.getElementById('edit-entry-desc').value;
    const category = document.getElementById('edit-entry-category').value;

    if (type === 'building') {
      const current = (window.getStoredBuildings ? window.getStoredBuildings() : []).find(b => b.id === id);
      const lat = parseFloat(document.getElementById('edit-entry-lat').value) || (current ? current.lat : 3.1390);
      const lng = parseFloat(document.getElementById('edit-entry-lng').value) || (current ? current.lng : 101.6869);
      await window.updateBuildingDoc(id, { name, desc, category, lat, lng });
    } else if (type === 'room') {
      await window.updateRoomDoc(id, { name, desc, category });
    } else if (type === 'facilities') {
      await window.updateFacilityDoc(id, { name, desc, category });
    }

    modal.classList.add('hidden');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  setupNavigation();
  setupAuthentication();
  setupAdminModal();
  setupEditModal();
  updateAdminUI();
});

window.openGenericEditModal = openGenericEditModal;
window.setIsAdmin = setIsAdmin;