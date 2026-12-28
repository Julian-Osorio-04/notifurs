const supabase = window.supabase.createClient(
  'https://nhexywstgnfpzkwsoals.supabase.co',
  'sb_publishable_iQa_YEDVwFqMleC5hzr9DQ_jBW5e5v9'
);

async function loadWorkspaceNotes(workspaceId) {
  const { data: notes, error } = await supabase
    .from('notes')
    .select(`
      *,
      creator:profiles!notes_created_by_fkey(display_name),
      editor:profiles!notes_last_edited_by_fkey(display_name)
    `)
    .eq('workspace_id', workspaceId)
    .order('updated_at', { ascending: false });

  if (error) {
    console.error('No se pudieron cargar las notas:', error);
    toast('No se pudieron cargar las notas');
    return [];
  }

  return notes;
}

const STORAGE = 'notimax_data_v1';
const db = loadDB();
let registerMode = false;
let sessionEmail = localStorage.getItem('notimax_session') || '';
let editingId = null;
let activeSharedNoteId = null;

function loadDB() {
  const fallback = { users: [], notes: [], codes: {} };
  try { return Object.assign(fallback, JSON.parse(localStorage.getItem(STORAGE)) || {}); }
  catch { return fallback; }
}
function saveDB() { localStorage.setItem(STORAGE, JSON.stringify(db)); }
function uid() { return crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random(); }
function escapeHTML(value = '') {
  return value.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}
function hash(value) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) { h ^= value.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
function currentUser() { return db.users.find(u => u.email === sessionEmail); }
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2200);
}
function setAuthMode(register) {
  registerMode = register;
  document.getElementById('nameField').classList.toggle('hidden', !register);
  document.getElementById('authTitle').textContent = register ? 'Únete al pack' : 'Bienvenid@';
  document.getElementById('authSubtitle').textContent = register ? 'Crea tu perfil y empieza tu cuaderno.' : 'Tus notas, tu comunidad y tus huellas.';
  document.getElementById('authSubmit').textContent = register ? 'Crear cuenta' : 'Iniciar sesión';
  document.getElementById('switchText').textContent = register ? '¿Ya tienes cuenta?' : '¿Aún no tienes cuenta?';
  document.getElementById('switchMode').textContent = register ? 'Iniciar sesión' : 'Crear cuenta';
  document.getElementById('authError').textContent = '';
}

document.getElementById('switchMode').addEventListener('click', () => setAuthMode(!registerMode));
document.getElementById('authForm').onsubmit = e => {
  e.preventDefault();
  const email = document.getElementById('email').value.trim().toLowerCase();
  const password = document.getElementById('password').value;
  const error = document.getElementById('authError');
  error.textContent = '';
  if (!email || password.length < 6) { error.textContent = 'Completa los datos (contraseña de al menos 6 caracteres).'; return; }
  if (registerMode) {
    const name = document.getElementById('displayName').value.trim();
    if (!name) { error.textContent = 'Escribe el nombre que aparecerá en tus notas.'; return; }
    if (db.users.some(u => u.email === email)) { error.textContent = 'Ese correo ya está registrado.'; return; }
    db.users.push({ email, password: hash(password), name });
    saveDB();
  } else {
    const user = db.users.find(u => u.email === email && u.password === hash(password));
    if (!user) { error.textContent = 'Correo o contraseña incorrectos.'; return; }
  }
  sessionEmail = email;
  localStorage.setItem('notimax_session', email);
  document.getElementById('authForm').reset();
  showApp();
};

function showApp() {
  const user = currentUser();
  if (!user) { showAuth(); return; }
  document.getElementById('authView').classList.add('hidden');
  document.getElementById('appView').classList.remove('hidden');
  document.getElementById('userChip').textContent = user.name;
  document.getElementById('profileName').value = user.name;
  renderNotes();
}
function showAuth() {
  document.getElementById('appView').classList.add('hidden');
  document.getElementById('authView').classList.remove('hidden');
  setAuthMode(false);
}
document.getElementById('logoutBtn').addEventListener('click', () => {
  sessionEmail = '';
  localStorage.removeItem('notimax_session');
  showAuth();
});

function renderNotes() {
  if (!currentUser()) return;
  const notes = [...db.notes].sort((a,b) => b.updatedAt - a.updatedAt);
  document.getElementById('noteCount').textContent = `${notes.length} nota${notes.length === 1 ? '' : 's'} compartida${notes.length === 1 ? '' : 's'}`;
  const grid = document.getElementById('notesGrid');
  if (!notes.length) {
    grid.innerHTML = '<div class="panel" style="max-width:none"><h3>El cuaderno está tranquilo</h3><p>Usa el botón + para dejar la primera huella.</p></div>';
    return;
  }
  const owners = [...new Set(notes.map(n => n.owner))];
  grid.innerHTML = owners.map(ownerEmail => {
    const owner = db.users.find(u => u.email === ownerEmail);
    const ownerName = owner ? owner.name : 'Usuario';
    const ownerNotes = notes.filter(n => n.owner === ownerEmail);
    return `<section class="note-group">
      <h3>Notas de ${escapeHTML(ownerName)}</h3>
      <div class="note-group-grid">${ownerNotes.map(n => `
        <article class="note-card">
          <h3>${escapeHTML(n.title || 'Sin título')}</h3>
          <p>${escapeHTML(n.body || 'Nota vacía.')}</p>
          <div class="meta">Última huella: ${escapeHTML(n.lastEditorName)} · ${new Date(n.updatedAt).toLocaleString()}</div>
          <div class="note-actions">
            <button onclick="editNote('${n.id}')">Editar</button>
            <button onclick="shareNote('${n.id}')">Código</button>
            <button onclick="deleteNote('${n.id}')">Borrar</button>
          </div>
        </article>`).join('')}</div>
    </section>`;
  }).join('');
}

function showView(name) {
  ['notes','editor','shared','profile'].forEach(v => document.getElementById(v + 'View').classList.add('hidden'));
  document.getElementById(name + 'View').classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name));
}
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
document.getElementById('addNote').addEventListener('click', () => openEditor());
function openEditor(note) {
  editingId = note ? note.id : null;
  document.getElementById('editorTitle').textContent = note ? 'Editar nota' : 'Nueva nota';
  document.getElementById('noteTitle').value = note ? note.title : '';
  document.getElementById('noteBody').value = note ? note.body : '';
  showView('editor');
}
window.editNote = id => openEditor(db.notes.find(n => n.id === id));
document.getElementById('cancelEditor').addEventListener('click', () => showView('notes'));
document.getElementById('saveNote').addEventListener('click', () => {
  const user = currentUser();
  const title = document.getElementById('noteTitle').value.trim();
  const body = document.getElementById('noteBody').value.trim();
  if (!title && !body) { toast('La nota está vacía'); return; }
  if (editingId) {
    const note = db.notes.find(n => n.id === editingId);
    if (note) Object.assign(note, { title, body, updatedAt: Date.now(), lastEditor: user.email, lastEditorName: user.name });
  } else {
    db.notes.push({ id: uid(), owner: user.email, title, body, createdAt: Date.now(), updatedAt: Date.now(), lastEditor: user.email, lastEditorName: user.name });
  }
  saveDB();
  editingId = null;
  renderNotes();
  showView('notes');
  toast('Nota guardada');
});
window.deleteNote = id => {
  const note = db.notes.find(n => n.id === id);
  if (!note) return;
  if (confirm('¿Borrar esta nota?')) {
    db.notes = db.notes.filter(n => n.id !== id);
    delete db.codes[id];
    saveDB();
    renderNotes();
    toast('Nota borrada');
  }
};

function randomCode() {
  const raw = hash(uid()).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  return 'FURRY-' + (raw || 'NOTES');
}
window.shareNote = id => {
  activeSharedNoteId = id;
  const code = db.codes[id]?.code || randomCode();
  db.codes[id] = { code };
  saveDB();
  if (navigator.clipboard) navigator.clipboard.writeText(code).catch(() => {});
  showView('shared');
  document.getElementById('shareCodeInput').value = code;
  document.getElementById('openedNote').innerHTML = `<div class="code-box"><div class="code">${escapeHTML(code)}</div><div class="timer">Código permanente · Copiado al portapapeles.</div></div>`;
};
document.getElementById('openCodeBtn').addEventListener('click', () => {
  const code = document.getElementById('shareCodeInput').value.trim().toUpperCase();
  const entry = Object.entries(db.codes).find(([, value]) => value.code === code);
  const match = entry ? db.notes.find(n => n.id === entry[0]) : null;
  const output = document.getElementById('openedNote');
  if (!match) { output.innerHTML = '<p style="color:#b33a35">Código inválido.</p>'; return; }
  activeSharedNoteId = match.id;
  output.innerHTML = `<div class="code-box"><div class="code">${escapeHTML(code)}</div><div class="timer">Código permanente</div></div>
    <h3>${escapeHTML(match.title || 'Sin título')}</h3><p style="white-space:pre-wrap">${escapeHTML(match.body)}</p>
    <div class="meta">Escrito/editado por ${escapeHTML(match.lastEditorName)} · ${new Date(match.updatedAt).toLocaleString()}</div>`;
});
document.getElementById('saveCodeBtn').addEventListener('click', () => {
  if (!activeSharedNoteId) { toast('Primero abre o comparte una nota'); return; }
  const code = document.getElementById('shareCodeInput').value.trim().toUpperCase();
  if (!/^[A-Z0-9-]+$/.test(code)) { toast('Usa letras, números y guiones'); return; }
  const inUse = Object.entries(db.codes).some(([id, value]) => id !== activeSharedNoteId && value.code === code);
  if (inUse) { toast('Ese código ya está en uso'); return; }
  db.codes[activeSharedNoteId] = { code };
  saveDB();
  toast('Código actualizado');
});
document.getElementById('saveProfile').addEventListener('click', () => {
  const name = document.getElementById('profileName').value.trim();
  if (!name) { toast('El nombre no puede estar vacío'); return; }
  currentUser().name = name;
  saveDB();
  document.getElementById('userChip').textContent = name;
  toast('Perfil actualizado');
});

if (sessionEmail && currentUser()) showApp(); else showAuth();
