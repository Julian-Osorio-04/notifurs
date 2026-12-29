(() => {
  // Evita iniciar el aplicativo dos veces si este archivo se carga más de una vez.
  if (window.__notimaxStarted) return;
  window.__notimaxStarted = true;

// Crea el cliente público de Supabase usado por el navegador.
const supabase = window.supabase.createClient(
  'https://nhexywstgnfpzkwsoals.supabase.co',
  'sb_publishable_iQa_YEDVwFqMleC5hzr9DQ_jBW5e5v9'
);

// Estados de navegación y edición que se mantienen mientras la página está abierta.
let registerMode = false;
let editingId = null;
let activeSharedNoteId = null;
let activeWorkspaceId = null;
let activeWorkspaceName = '';
let currentSupabaseUser = null;
let currentProfile = null;
let workspaceNotes = [];
let pendingRegistrationCode = '';

// Convierte texto dinámico en contenido seguro para insertar dentro de HTML.
function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// Muestra una notificación temporal en la interfaz.
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2200);
}

// Cambia los textos y campos visibles según el modo de acceso o registro.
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

// Obtiene el perfil público asociado a un usuario autenticado.
async function getProfile(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Selecciona un workspace solicitado o vuelve al espacio propio por defecto.
async function ensureWorkspace(userId) {
  const requestedWorkspaceId = new URL(location.href).searchParams.get('workspace');

  if (requestedWorkspaceId) {
    const { data: selectedMembership, error } = await supabase
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', userId)
      .eq('workspace_id', requestedWorkspaceId)
      .maybeSingle();

    if (error) throw error;
    if (selectedMembership) return selectedMembership.workspace_id;
  }

  return ensurePersonalWorkspace(userId);
}

// Busca o crea el espacio del usuario y asegura que conserve acceso a él.
async function ensurePersonalWorkspace(userId) {
  const { data: workspaces, error: workspaceError } = await supabase
    .from('workspaces')
    .select('id')
    .eq('created_by', userId)
    .order('created_at', { ascending: true })
    .limit(1);

  if (workspaceError) throw workspaceError;

  let workspaceId = workspaces?.[0]?.id;
  if (!workspaceId) {
    const { data: workspace, error } = await supabase
      .from('workspaces')
      .insert({ name: 'Pack compartido', created_by: userId })
      .select('id')
      .single();

    if (error) throw error;
    workspaceId = workspace.id;
  }

  const { data: membership, error: membershipError } = await supabase
    .from('workspace_members')
    .select('workspace_id')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .maybeSingle();

  if (membershipError) throw membershipError;
  if (!membership) {
    const { error } = await supabase
      .from('workspace_members')
      .insert({ workspace_id: workspaceId, user_id: userId, role: 'owner' });

    if (error) throw error;
  }

  setSelectedWorkspace(workspaceId);
  return workspaceId;
}

// Guarda el workspace seleccionado en la URL para conservarlo al recargar.
function setSelectedWorkspace(workspaceId) {
  const url = new URL(location.href);
  url.searchParams.set('workspace', workspaceId);
  history.replaceState({}, '', url);
}

// Consulta las notas del workspace activo y añade los nombres de sus autores.
async function loadWorkspaceNotes() {
  if (!activeWorkspaceId) return [];
  const { data, error } = await supabase
    .from('notes')
    .select('*')
    .eq('workspace_id', activeWorkspaceId)
    .order('updated_at', { ascending: false });

  if (error) throw error;

  const notes = data || [];
  const userIds = [...new Set(notes.flatMap(note =>
    [note.created_by, note.last_edited_by].filter(Boolean)
  ))];

  if (!userIds.length) return notes;

  const { data: profiles, error: profilesError } = await supabase
    .from('profiles')
    .select('id, display_name')
    .in('id', userIds);

  if (profilesError) throw profilesError;

  const profilesById = Object.fromEntries(
    (profiles || []).map(profile => [profile.id, profile])
  );

  const metadataName = currentSupabaseUser?.user_metadata?.display_name?.trim();
  if (metadataName && profilesById[currentSupabaseUser.id]) {
    profilesById[currentSupabaseUser.id] = {
      ...profilesById[currentSupabaseUser.id],
      display_name: metadataName
    };
  }

  return notes.map(note => ({
    ...note,
    creator: profilesById[note.created_by] || null,
    editor: profilesById[note.last_edited_by] || null
  }));
}

// Carga el nombre del workspace activo y lo muestra en el encabezado.
async function loadActiveWorkspaceInfo() {
  if (!activeWorkspaceId) return;
  const { data: workspace, error } = await supabase
    .from('workspaces')
    .select('id,name,created_by')
    .eq('id', activeWorkspaceId)
    .maybeSingle();

  if (error) {
    console.error(error);
    return;
  }

  let ownerName = '';
  if (workspace?.created_by) {
    const { data: ownerProfile, error: ownerError } = await supabase
      .from('profiles')
      .select('display_name')
      .eq('id', workspace.created_by)
      .maybeSingle();

    if (!ownerError) {
      ownerName = ownerProfile?.display_name?.trim() || '';
    }
  }

  activeWorkspaceName = ownerName || workspace?.name || 'Cuaderno compartido';
  document.getElementById('instanceTitle').textContent =
    `Instancia de ${activeWorkspaceName}`;
  document.getElementById('leaveInstanceBtn').classList.remove('hidden');
}

// Muestra una sección de la aplicación y actualiza los botones de navegación activos.
function showView(name) {
  ['notes', 'editor', 'shared', 'profile'].forEach(v =>
    document.getElementById(v + 'View').classList.add('hidden')
  );
  document.getElementById(name + 'View').classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.view === name)
  );
}

// Construye las tarjetas de notas agrupadas por autor.
function renderNotes() {
  document.getElementById('noteCount').textContent =
    `${workspaceNotes.length} nota${workspaceNotes.length === 1 ? '' : 's'} compartida${workspaceNotes.length === 1 ? '' : 's'}`;
  const grid = document.getElementById('notesGrid');

  if (!workspaceNotes.length) {
    grid.innerHTML = '<div class="panel" style="max-width:none"><h3>El cuaderno está tranquilo</h3><p>Usa el botón + para dejar la primera huella.</p></div>';
    return;
  }

  const authors = [...new Set(workspaceNotes.map(note => note.created_by))];
  grid.innerHTML = authors.map(authorId => {
    const note = workspaceNotes.find(item => item.created_by === authorId);
    const authorName = note?.creator?.display_name || 'Usuario';
    const authorNotes = workspaceNotes.filter(item => item.created_by === authorId);
    return `<section class="note-group">
      <h3>Notas de ${escapeHTML(authorName)}</h3>
      <div class="note-group-grid">${authorNotes.map(item => `
        <article class="note-card">
          <h3>${escapeHTML(item.title || 'Sin título')}</h3>
          <p>${escapeHTML(item.body || 'Nota vacía.')}</p>
          <div class="meta">Última huella: ${escapeHTML(item.editor?.display_name || item.creator?.display_name || 'Usuario')} · ${new Date(item.updated_at).toLocaleString()}</div>
          <div class="note-actions">
            <button onclick="editNote('${item.id}')">Editar</button>
            <button onclick="deleteNote('${item.id}')">Borrar</button>
          </div>
        </article>`).join('')}</div>
    </section>`;
  }).join('');
}

// Recarga la información del workspace, las notas y su representación visual.
async function refreshNotes() {
  try {
    await loadActiveWorkspaceInfo();
    workspaceNotes = await loadWorkspaceNotes();
    renderNotes();
  } catch (error) {
    console.error(error);
    toast(error.message || 'No se pudieron cargar las notas');
  }
}

// Permite actualizar manualmente las notas y deshabilita el botón mientras se procesa.
document.getElementById('refreshNotesBtn').addEventListener('click', async () => {
  const button = document.getElementById('refreshNotesBtn');
  button.disabled = true;
  await refreshNotes();
  button.disabled = false;
  toast('Notas actualizadas');
});

// Configura el workspace y el perfil después de que un usuario inicia sesión.
async function showApp(user) {
  currentSupabaseUser = user;
  try {
    currentProfile = await getProfile(user.id);
    const metadataName = user.user_metadata?.display_name?.trim();
    if (metadataName && (!currentProfile?.display_name || currentProfile.display_name === 'Usuario')) {
      const { error: profileUpdateError } = await supabase
        .from('profiles')
        .update({ display_name: metadataName })
        .eq('id', user.id);

      if (!profileUpdateError) {
        currentProfile = { id: user.id, display_name: metadataName };
      }
    }
    activeWorkspaceId = await ensureWorkspace(user.id);

    const friendCode = (pendingRegistrationCode ||
      user.user_metadata?.display_name || '').trim().toUpperCase();
    if (friendCode && friendCode.length >= 3 && friendCode.length <= 32) {
      const { data: workspaceId, error: joinError } = await supabase.rpc(
        'join_workspace_by_code',
        { p_code: friendCode }
      );

      if (!joinError && workspaceId) {
        if (workspaceId === activeWorkspaceId) {
          setSelectedWorkspace(workspaceId);
        } else {
          const { data: membership } = await supabase
            .from('workspace_members')
            .select('workspace_id')
            .eq('workspace_id', workspaceId)
            .eq('user_id', user.id)
            .maybeSingle();
          if (membership) {
            activeWorkspaceId = workspaceId;
            setSelectedWorkspace(workspaceId);
          }
        }
      } else if (!workspaceId) {
        const { error: codeError } = await supabase
          .from('workspace_codes')
          .upsert({
            workspace_id: activeWorkspaceId,
            code: friendCode,
            updated_by: user.id
          });

        if (codeError) throw codeError;
      }
    }
    pendingRegistrationCode = '';
  } catch (error) {
    console.error(error);
    document.getElementById('authError').textContent =
      error.message || 'No se pudo configurar el workspace.';
  }

  const name = currentProfile?.display_name || user.email;
  document.getElementById('authView').classList.add('hidden');
  document.getElementById('appView').classList.remove('hidden');
  document.getElementById('userChip').textContent = name;
  document.getElementById('profileName').value = name;
  document.getElementById('profileEmail').value = user.email || '';
  await refreshNotes();
}

// Oculta la aplicación y muestra el formulario de autenticación.
function showAuth() {
  document.getElementById('appView').classList.add('hidden');
  document.getElementById('authView').classList.remove('hidden');
  setAuthMode(false);
}

// Cambia entre los modos de inicio de sesión y creación de cuenta.
document.getElementById('switchMode').addEventListener('click', () => setAuthMode(!registerMode));
// Procesa el envío del formulario de autenticación.
document.getElementById('authForm').onsubmit = async e => {
  e.preventDefault();
  const email = document.getElementById('email').value.trim().toLowerCase();
  const password = document.getElementById('password').value;
  const name = document.getElementById('displayName').value.trim();
  const error = document.getElementById('authError');
  error.textContent = '';

  if (!email || password.length < 6) {
    error.textContent = 'Completa el correo y usa al menos 6 caracteres.';
    return;
  }

  if (registerMode) {
    if (!name) {
      error.textContent = 'Escribe el nombre que aparecerá en tus notas.';
      return;
    }
    if (name.length < 3 || name.length > 32 || /[\u0000-\u001f\u007f]/.test(name)) {
      error.textContent = 'El nombre debe tener 3–32 caracteres y no controles.';
      return;
    }
    pendingRegistrationCode = name;
    const submitButton = document.getElementById('authSubmit');
    submitButton.disabled = true;
    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { display_name: name },
          emailRedirectTo: 'https://notifurs.netlify.app/'
        }
      });
      if (signUpError) {
        error.textContent = signUpError.message;
        return;
      }
      if (!data.session) {
        error.textContent = 'Cuenta creada. Revisa tu correo y confirma la cuenta.';
        return;
      }
      await showApp(data.session.user);
    } finally {
      submitButton.disabled = false;
    }
  } else {
    const { data: loginResult, error: invokeError } =
      await supabase.functions.invoke('login-with-lockout', {
        body: { email, password }
      });

    if (invokeError) {
      error.textContent = invokeError.message;
      return;
    }

    if (loginResult?.error) {
      error.textContent = loginResult.error;
      return;
    }

    const session = loginResult?.session;
    if (!session?.access_token || !session?.refresh_token) {
      error.textContent = 'No se pudo iniciar la sesión';
      return;
    }

    const { data: sessionResult, error: sessionError } =
      await supabase.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token
      });

    if (sessionError) {
      error.textContent = sessionError.message;
      return;
    }
    await showApp(sessionResult.user);
  }
};

// Cierra la sesión y limpia el workspace seleccionado en la URL.
document.getElementById('logoutBtn').addEventListener('click', async () => {
  await supabase.auth.signOut();
  currentSupabaseUser = null;
  activeWorkspaceId = null;
  const url = new URL(location.href);
  url.searchParams.delete('workspace');
  history.replaceState({}, '', url);
  showAuth();
});

// Conecta los botones de navegación lateral y móvil con sus vistas.
document.querySelectorAll('[data-view]').forEach(b =>
  b.addEventListener('click', () => showView(b.dataset.view))
);
// Abre el editor en modo de creación de una nueva nota.
document.getElementById('addNote').addEventListener('click', () => openEditor());

// Abre el editor y carga los datos si se está editando una nota existente.
function openEditor(note) {
  editingId = note ? note.id : null;
  document.getElementById('editorTitle').textContent = note ? 'Editar nota' : 'Nueva nota';
  document.getElementById('noteTitle').value = note ? note.title : '';
  document.getElementById('noteBody').value = note ? note.body : '';
  showView('editor');
}

// Expone la edición de notas a los botones generados dentro de las tarjetas.
window.editNote = id => openEditor(workspaceNotes.find(note => note.id === id));
// Cancela la edición y vuelve al listado de notas.
document.getElementById('cancelEditor').addEventListener('click', () => showView('notes'));

// Crea o actualiza una nota en el workspace activo.
document.getElementById('saveNote').addEventListener('click', async () => {
  if (!currentSupabaseUser || !activeWorkspaceId) return;
  const title = document.getElementById('noteTitle').value.trim();
  const body = document.getElementById('noteBody').value.trim();
  if (!title && !body) {
    toast('La nota está vacía');
    return;
  }

  if (editingId) {
    const { error } = await supabase
      .from('notes')
      .update({ title, body, last_edited_by: currentSupabaseUser.id, updated_at: new Date().toISOString() })
      .eq('id', editingId);
    if (error) {
      toast(error.message);
      return;
    }
  } else {
    const { error } = await supabase
      .from('notes')
      .insert({
        workspace_id: activeWorkspaceId,
        title,
        body,
        created_by: currentSupabaseUser.id,
        last_edited_by: currentSupabaseUser.id
      });
    if (error) {
      toast(error.message);
      return;
    }
  }

  editingId = null;
  await refreshNotes();
  showView('notes');
  toast('Nota guardada');
});

// Elimina una nota tras pedir confirmación al usuario.
window.deleteNote = async id => {
  if (!confirm('¿Borrar esta nota?')) return;
  const { error } = await supabase.from('notes').delete().eq('id', id);
  if (error) {
    toast(error.message);
    return;
  }
  await refreshNotes();
  toast('Nota borrada');
};

// Guarda cambios en el nombre visible del perfil.
document.getElementById('saveProfile').addEventListener('click', async () => {
  if (!currentSupabaseUser) return;
  const name = document.getElementById('profileName').value.trim();
  if (!name) {
    toast('El nombre no puede estar vacío');
    return;
  }
  const { error } = await supabase
    .from('profiles')
    .update({ display_name: name })
    .eq('id', currentSupabaseUser.id);
  if (error) {
    toast(error.message);
    return;
  }
  currentProfile = { ...(currentProfile || {}), display_name: name };
  document.getElementById('userChip').textContent = name;
  toast('Perfil actualizado');
});

// Solicita el cambio del correo electrónico de autenticación.
document.getElementById('saveEmail').addEventListener('click', async () => {
  if (!currentSupabaseUser) return;
  const email = document.getElementById('profileEmail').value.trim().toLowerCase();
  if (!email) {
    toast('Escribe el correo electrónico');
    return;
  }

  const { data, error } = await supabase.auth.updateUser({ email });
  if (error) {
    console.error(error);
    toast(error.message);
    return;
  }

  if (data.user?.email) currentSupabaseUser = data.user;
  toast('Revisa tu correo: puede requerirse confirmación');
});

// Solicita la eliminación permanente de la cuenta mediante una Edge Function.
document.getElementById('deleteAccountBtn').addEventListener('click', async () => {
  if (!currentSupabaseUser) return;
  if (!confirm('¿Eliminar permanentemente tu cuenta? Esta acción no se puede deshacer.')) return;

  const { error } = await supabase.functions.invoke('delete-account');
  if (error) {
    console.error(error);
    toast(error.message || 'No se pudo eliminar la cuenta');
    return;
  }

  await supabase.auth.signOut();
  toast('Cuenta eliminada');
  location.reload();
});

// Genera un código aleatorio de workspace; actualmente no se invoca en el flujo principal.
function randomWorkspaceCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let value = '';
  const bytes = new Uint32Array(6);
  crypto.getRandomValues(bytes);
  for (const byte of bytes) value += alphabet[byte % alphabet.length];
  return `FURRY-${value}`;
}

// Muestra el código/nombre que otros usuarios pueden usar para abrir el workspace principal.
async function loadWorkspaceCode() {
  if (!activeWorkspaceId || !currentSupabaseUser) return;
  const output = document.getElementById('openedNote');
  const name = (currentProfile?.display_name || '').trim();

  if (name.length < 3) {
    output.innerHTML = '<p>Configura tu nombre de perfil para crear tu código.</p>';
    return;
  }

  const { data: workspaces, error: workspaceError } = await supabase
    .from('workspaces')
    .select('id')
    .eq('created_by', currentSupabaseUser.id)
    .order('created_at', { ascending: true })
    .limit(1);

  if (workspaceError) {
    output.innerHTML = `<p style="color:#b33a35">${escapeHTML(workspaceError.message)}</p>`;
    return;
  }

  const primaryWorkspaceId = workspaces?.[0]?.id;
  if (!primaryWorkspaceId) {
    output.innerHTML = '<p>No se encontró tu espacio principal.</p>';
    return;
  }

  const code = name.toUpperCase();
  const { error: codeError } = await supabase
    .from('workspace_codes')
    .upsert({
      workspace_id: primaryWorkspaceId,
      code,
      updated_by: currentSupabaseUser.id
    });

  if (codeError) {
    output.innerHTML = `<p style="color:#b33a35">${escapeHTML(codeError.message)}</p>`;
    return;
  }

  output.innerHTML =
    `<div class="code-box"><div class="code">${escapeHTML(code)}</div>
     <div class="timer">Tu nombre/código para compartir</div></div>`;
}

// Gestiona la lista privada de espacios compartidos.
async function saveWorkspaceBookmark(workspaceId) {
  const { error } = await supabase
    .from('workspace_bookmarks')
    .upsert(
      { user_id: currentSupabaseUser.id, workspace_id: workspaceId },
      { onConflict: 'user_id,workspace_id' }
    );
  if (error) throw error;
}

// Muestra únicamente los espacios guardados y accesibles para el usuario actual.
async function loadSavedWorkspaces() {
  const output = document.getElementById('savedWorkspaces');
  if (!currentSupabaseUser) return;
  output.innerHTML = '<p>Cargando espacios guardados...</p>';

  try {
    const { data: bookmarks, error: bookmarkError } = await supabase
      .from('workspace_bookmarks')
      .select('workspace_id, created_at')
      .eq('user_id', currentSupabaseUser.id)
      .order('created_at', { ascending: false });
    if (bookmarkError) throw bookmarkError;

    const { data: memberships, error: membershipError } = await supabase
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', currentSupabaseUser.id);
    if (membershipError) throw membershipError;

    const memberWorkspaceIds = new Set((memberships || []).map(item => item.workspace_id));
    const savedBookmarks = (bookmarks || []).filter(item =>
      memberWorkspaceIds.has(item.workspace_id)
    );

    if (!savedBookmarks.length) {
      output.innerHTML = '<p>Aún no has guardado espacios. Agrega uno con el nombre o código de tu amigo.</p>';
      return;
    }

    const { data: workspaces, error: workspaceError } = await supabase
      .from('workspaces')
      .select('id, name, created_by')
      .in('id', savedBookmarks.map(item => item.workspace_id));
    if (workspaceError) throw workspaceError;

    const ownerIds = [...new Set((workspaces || []).map(item => item.created_by).filter(Boolean))];
    let profiles = [];
    if (ownerIds.length) {
      const { data, error: profileError } = await supabase
        .from('profiles')
        .select('id, display_name')
        .in('id', ownerIds);
      if (profileError) throw profileError;
      profiles = data || [];
    }

    const profilesById = Object.fromEntries(profiles.map(profile => [profile.id, profile]));
    const workspacesById = Object.fromEntries((workspaces || []).map(workspace => [
      workspace.id,
      workspace
    ]));
    const visibleBookmarks = savedBookmarks.filter(item => workspacesById[item.workspace_id]);

    if (!visibleBookmarks.length) {
      output.innerHTML = '<p>No se encontraron los espacios guardados.</p>';
      return;
    }

    output.innerHTML = `<div class="saved-workspace-list">${visibleBookmarks.map(item => {
      const workspace = workspacesById[item.workspace_id];
      const ownerName = profilesById[workspace.created_by]?.display_name?.trim();
      const label = ownerName || workspace.name || 'Espacio compartido';
      return `<article class="saved-workspace">
        <strong>${escapeHTML(label)}</strong>
        <div class="saved-workspace-actions">
          <button class="link-btn" type="button" data-open-workspace="${escapeHTML(workspace.id)}">Abrir</button>
          <button class="link-btn" type="button" data-remove-workspace="${escapeHTML(workspace.id)}">Quitar</button>
        </div>
      </article>`;
    }).join('')}</div>`;
  } catch (error) {
    console.error(error);
    output.innerHTML = `<p class="error-message">${escapeHTML(error.message || 'No se pudieron cargar los espacios guardados.')}</p>`;
  }
}

// Abre un espacio guardado o lo quita de la lista privada.
document.getElementById('savedWorkspaces').addEventListener('click', async event => {
  const openButton = event.target.closest('[data-open-workspace]');
  const removeButton = event.target.closest('[data-remove-workspace]');

  if (openButton) {
    const workspaceId = openButton.dataset.openWorkspace;
    const { data: membership, error } = await supabase
      .from('workspace_members')
      .select('workspace_id')
      .eq('workspace_id', workspaceId)
      .eq('user_id', currentSupabaseUser.id)
      .maybeSingle();
    if (error) {
      toast(error.message);
      return;
    }
    if (!membership) {
      toast('Ya no tienes acceso a este espacio. Vuelve a agregarlo con su código.');
      await loadSavedWorkspaces();
      return;
    }
    activeWorkspaceId = workspaceId;
    setSelectedWorkspace(workspaceId);
    await refreshNotes();
    showView('notes');
    return;
  }

  if (removeButton) {
    const { error } = await supabase
      .from('workspace_bookmarks')
      .delete()
      .eq('workspace_id', removeButton.dataset.removeWorkspace)
      .eq('user_id', currentSupabaseUser.id);
    if (error) {
      toast(error.message);
      return;
    }
    await loadSavedWorkspaces();
    toast('Espacio quitado de tus guardados');
  }
});

// Busca un espacio por código y lo agrega a los guardados.
document.getElementById('openCodeBtn').addEventListener('click', async () => {
  const code = document.getElementById('shareCodeInput').value.trim().toUpperCase();
  if (code.length < 3 || code.length > 32) {
    toast('Escribe un nombre/código de 3–32 caracteres');
    return;
  }

  const { data: workspaceId, error } = await supabase.rpc(
    'join_workspace_by_code',
    { p_code: code }
  );

  if (error) {
    console.error(error);
    document.getElementById('openedNote').innerHTML =
      `<p style="color:#b33a35">${escapeHTML(error.message)}</p>`;
    return;
  }

  if (!workspaceId) {
    document.getElementById('openedNote').innerHTML =
      '<p style="color:#b33a35">Código no encontrado.</p>';
    return;
  }

  activeWorkspaceId = workspaceId;
  setSelectedWorkspace(workspaceId);
  try {
    await saveWorkspaceBookmark(workspaceId);
  } catch (bookmarkError) {
    console.error(bookmarkError);
    document.getElementById('openedNote').innerHTML =
      `<p class="error-message">${escapeHTML(bookmarkError.message || 'No se pudo guardar el espacio.')}</p>`;
    return;
  }
  await refreshNotes();
  await loadSavedWorkspaces();
  document.getElementById('openedNote').innerHTML =
    '<p>Espacio agregado a tus guardados.</p>';
});

// Retira al usuario del workspace activo y vuelve a su espacio personal.
document.getElementById('leaveInstanceBtn').addEventListener('click', async () => {
  if (!activeWorkspaceId || !currentSupabaseUser) return;
  if (!confirm(`¿Salir de la instancia "${activeWorkspaceName}"?`)) return;

  const { error } = await supabase
    .from('workspace_members')
    .delete()
    .eq('workspace_id', activeWorkspaceId)
    .eq('user_id', currentSupabaseUser.id);

  if (error) {
    toast(error.message);
    return;
  }

  const url = new URL(location.href);
  url.searchParams.delete('workspace');
  history.replaceState({}, '', url);
  activeWorkspaceId = null;
  activeWorkspaceName = '';

  try {
    activeWorkspaceId = await ensurePersonalWorkspace(currentSupabaseUser.id);
  } catch (ensureError) {
    toast(ensureError.message || 'No se pudo cambiar de instancia');
    return;
  }

  await refreshNotes();
  showView('shared');
  document.getElementById('shareCodeInput').value = '';
  document.getElementById('openedNote').innerHTML =
    '<p>Ya puedes ingresar el código de otra instancia.</p>';
});

// Extiende showView para cargar el código compartido al entrar en esa sección.
const originalShowView = showView;
showView = name => {
  originalShowView(name);
  if (name === 'shared') {
    loadWorkspaceCode();
    loadSavedWorkspaces();
  }
};

// Responde a cambios de sesión y mantiene sincronizadas las vistas de acceso y aplicación.
supabase.auth.onAuthStateChange((_event, session) => {
  if (session?.user) showApp(session.user);
  else showAuth();
});

// Comprueba la sesión existente al cargar la página.
supabase.auth.getSession().then(({ data }) => {
  if (data.session?.user) showApp(data.session.user);
  else showAuth();
});
})();
