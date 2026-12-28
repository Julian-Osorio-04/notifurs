(() => {
  if (window.__notimaxStarted) return;
  window.__notimaxStarted = true;

const supabase = window.supabase.createClient(
  'https://nhexywstgnfpzkwsoals.supabase.co',
  'sb_publishable_iQa_YEDVwFqMleC5hzr9DQ_jBW5e5v9'
);

let registerMode = false;
let editingId = null;
let activeSharedNoteId = null;
let activeWorkspaceId = null;
let activeWorkspaceName = '';
let currentSupabaseUser = null;
let currentProfile = null;
let workspaceNotes = [];
let pendingRegistrationCode = '';

function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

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

async function getProfile(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function ensureWorkspace(userId) {
  const url = new URL(location.href);
  const requestedWorkspaceId = url.searchParams.get('workspace');

  if (requestedWorkspaceId) {
    const { data: selectedMembership, error: selectedError } = await supabase
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', userId)
      .eq('workspace_id', requestedWorkspaceId)
      .maybeSingle();

    if (selectedError) throw selectedError;
    if (selectedMembership) return selectedMembership.workspace_id;
  }

  const { data: memberships, error: membershipError } = await supabase
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', userId)
    .order('joined_at', { ascending: false })
    .limit(1);

  if (membershipError) throw membershipError;
  if (memberships?.length) {
    setSelectedWorkspace(memberships[0].workspace_id);
    return memberships[0].workspace_id;
  }

  const { data: workspace, error: workspaceError } = await supabase
    .from('workspaces')
    .insert({ name: 'Pack compartido', created_by: userId })
    .select('id')
    .single();

  if (workspaceError) throw workspaceError;

  const { error: memberError } = await supabase
    .from('workspace_members')
    .insert({ workspace_id: workspace.id, user_id: userId, role: 'owner' });

  if (memberError) throw memberError;
  setSelectedWorkspace(workspace.id);
  return workspace.id;
}

function setSelectedWorkspace(workspaceId) {
  const url = new URL(location.href);
  url.searchParams.set('workspace', workspaceId);
  history.replaceState({}, '', url);
}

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

function showView(name) {
  ['notes', 'editor', 'shared', 'profile'].forEach(v =>
    document.getElementById(v + 'View').classList.add('hidden')
  );
  document.getElementById(name + 'View').classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.view === name)
  );
}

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

document.getElementById('refreshNotesBtn').addEventListener('click', async () => {
  const button = document.getElementById('refreshNotesBtn');
  button.disabled = true;
  await refreshNotes();
  button.disabled = false;
  toast('Notas actualizadas');
});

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

function showAuth() {
  document.getElementById('appView').classList.add('hidden');
  document.getElementById('authView').classList.remove('hidden');
  setAuthMode(false);
}

document.getElementById('switchMode').addEventListener('click', () => setAuthMode(!registerMode));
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
    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { display_name: name } }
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

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await supabase.auth.signOut();
  currentSupabaseUser = null;
  activeWorkspaceId = null;
  const url = new URL(location.href);
  url.searchParams.delete('workspace');
  history.replaceState({}, '', url);
  showAuth();
});

document.querySelectorAll('[data-view]').forEach(b =>
  b.addEventListener('click', () => showView(b.dataset.view))
);
document.getElementById('addNote').addEventListener('click', () => openEditor());

function openEditor(note) {
  editingId = note ? note.id : null;
  document.getElementById('editorTitle').textContent = note ? 'Editar nota' : 'Nueva nota';
  document.getElementById('noteTitle').value = note ? note.title : '';
  document.getElementById('noteBody').value = note ? note.body : '';
  showView('editor');
}

window.editNote = id => openEditor(workspaceNotes.find(note => note.id === id));
document.getElementById('cancelEditor').addEventListener('click', () => showView('notes'));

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

function randomWorkspaceCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let value = '';
  const bytes = new Uint32Array(6);
  crypto.getRandomValues(bytes);
  for (const byte of bytes) value += alphabet[byte % alphabet.length];
  return `FURRY-${value}`;
}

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
  await refreshNotes();
  document.getElementById('openedNote').innerHTML =
    '<p>Cuaderno compartido abierto.</p>';
});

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
    activeWorkspaceId = await ensureWorkspace(currentSupabaseUser.id);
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

const originalShowView = showView;
showView = name => {
  originalShowView(name);
  if (name === 'shared') loadWorkspaceCode();
};

supabase.auth.onAuthStateChange((_event, session) => {
  if (session?.user) showApp(session.user);
  else showAuth();
});

supabase.auth.getSession().then(({ data }) => {
  if (data.session?.user) showApp(data.session.user);
  else showAuth();
});
})();
