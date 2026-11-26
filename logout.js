// --- Logout Screen Module ---
document.addEventListener('DOMContentLoaded', () => {
  const logoutBtn = document.getElementById('logout-submit-btn');

  if (!logoutBtn) return;

  logoutBtn.addEventListener('click', () => {
    window.setIsAdmin(false);

    // Dynamic reset borang login
    const userField = document.getElementById('login-username');
    const passField = document.getElementById('login-password');
    if (userField) userField.value = '';
    if (passField) passField.value = '';

    // Tukar paparan kembali ke skrin Login
    const screens = document.querySelectorAll('.screen');
    const navItems = document.querySelectorAll('.nav-item');

    screens.forEach(s => s.classList.remove('active'));
    document.getElementById('screen-login').classList.add('active');

    const authNavItem = document.getElementById('nav-auth-item');
    navItems.forEach(n => n.classList.remove('active'));
    if (authNavItem) authNavItem.classList.add('active');
  });
});