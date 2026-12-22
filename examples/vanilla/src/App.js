import { mount } from './mount';

let root;
function start(generation) {
  root = mount(({ add, remove, update }) => {
    const page = add(null, 'View', { style: { padding: 24, gap: 12, backgroundColor: '#f6f8ff', flexGrow: 1 } });
    function label(parent, value) {
      const text = add(parent, 'Text', { style: { fontSize: 20, color: '#182646' } });
      const run = add(text, '#text', { value });
      return (next) => update(run, { value: next });
    }
    function button(parent, title, click) {
      const control = add(
        parent,
        'View',
        {
          role: 'button',
          'aria-label': title,
          tabIndex: 0,
          style: { padding: 12, borderRadius: 10, backgroundColor: '#dce7ff' },
        },
        { click },
      );
      label(control, title);
    }

    label(page, 'Plain JavaScript');
    const menu = add(page, 'View', { style: { gap: 8 } });
    function screen(name, open) {
      button(menu, name, () => {
        remove(menu);
        open();
      });
    }

    screen('Edit nodes', () => {
      let card;
      let rename;
      const status = label(page, 'No card');
      button(page, 'Create', () => {
        if (card) return;
        card = add(page, 'View', { style: { padding: 16, backgroundColor: '#fff' } });
        rename = label(card, 'First draft');
        status('Card created');
      });
      button(page, 'Update', () => {
        if (card) rename('Final draft');
      });
      button(page, 'Remove', () => {
        if (!card) return;
        remove(card);
        card = null;
        status('Card removed');
      });
    });
    screen('Press', () => {
      let count = 0;
      const show = label(page, 'Presses 0');
      button(page, 'Increment', () => show('Presses ' + ++count));
    });
    screen('Text input', () => {
      const show = label(page, 'Enter a name');
      add(
        page,
        'TextInput',
        {
          'aria-label': 'Name',
          placeholder: 'Name',
          style: {
            padding: 10,
            fontSize: 18,
            height: 48,
            backgroundColor: '#fff',
            color: '#182646',
          },
        },
        { input: (e) => show('Hello ' + e.target.value) },
      );
    });
    screen('Modal', () => {
      const status = label(page, 'Dialog closed');
      button(page, 'Open dialog', () => {
        status('Dialog open');
        const close = () => {
          remove(dialog);
          status('Dialog closed');
        };
        const dialog = add(
          page,
          'Modal',
          {
            role: 'dialog',
            visible: true,
            open: true,
            'aria-modal': 'true',
            style: {
              position: 'fixed',
              left: 0,
              top: 0,
              width: '100vw',
              height: '100dvh',
              padding: 32,
              justifyContent: 'center',
              backgroundColor: '#fff',
              zIndex: 10,
              gap: 16,
            },
          },
          { requestclose: close },
        );
        label(dialog, 'Confirm choice');
        button(dialog, 'Close dialog', close);
      });
    });
    screen('Root lifetime', () => {
      label(page, 'Mounted ' + generation);
      button(page, 'Mount again', () => {
        root.unmount();
        start(generation + 1);
      });
    });
  });
}
start(1);
