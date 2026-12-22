// ============================================================
//  Learn with Raj — pickers.js
//  A list to choose a subject or university from. Its last choice lets students type a new one.
// ============================================================

// The <select> keeps its first, empty option. data-add names the last choice,
// data-example is the hint in the text box and data-max its longest length.
function picker(id) {
  const select = document.getElementById(id);
  const add    = new Option(select.dataset.add);
  const input  = document.createElement('input');
  input.className   = 'form-input';
  input.placeholder = select.dataset.example;
  input.maxLength   = select.dataset.max;
  input.setAttribute('aria-label', select.dataset.add);
  select.append(add);
  select.after(input);

  const isNew = () => add.selected;
  const show  = () => { input.hidden = !isNew(); };
  select.addEventListener('change', () => { show(); if (isNew()) input.focus(); });
  show();

  return {
    isNew,
    value: () => (isNew() ? input.value.trim() : select.value),
    // Shows these names, and keeps the current choice when it is still there
    fill(names) {
      const keep = isNew() ? null : select.value;
      [...select.options].slice(1).forEach(o => { if (o !== add) o.remove(); });
      add.before(...names.map(name => new Option(name, name)));
      if (keep !== null) select.value = names.includes(keep) ? keep : '';
    },
    // Chooses a name, or types it in when it is not in the list. An empty name clears the choice.
    set(name) {
      const known = [...select.options].find(o => o !== add && o.value.toLowerCase() === name.toLowerCase());
      input.value = known ? '' : name;
      (known ?? add).selected = true;
      show();
    },
    startNew() {
      add.selected = true;
      show();
      input.focus({ preventScroll: true });
    },
  };
}

// The upload form
export const subjectPicker    = picker('note-subject');
export const universityPicker = picker('note-university');
// The request form
export const requestSubjectPicker    = picker('request-subject');
export const requestUniversityPicker = picker('request-university');
