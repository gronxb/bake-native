import { Pressable } from '@bake-native/octane';
import { Picker } from '@bake-native/octane/ui';
import { useState } from 'octane';
import { FOLDERS, MESSAGES, OPEN } from './data.js';

// A small mail app for the parity gate (tests/e2e/parity5): mostly text, lists and a form.
// Phone: one column (folders, the list, the open message). From 760 px: the list beside the
// reading pane. The first view (DEFAULT_VIEW) is baked; keep it a constant.
const DEFAULT_VIEW = 'inbox';
// Native draws no list markers: the ordered list numbers itself.
const POINTS = OPEN.points.map((text, i) => ({ n: i + 1, text }));

function Item(props) @{
  const m = props.m;
  <view class={m.id === props.selected ? 'msg msg-on' : 'msg'} role="button" aria-label={m.subject} onClick={() => props.onOpen(m.id)}>
    <view class="msg-top">
      <view class={m.unread ? 'dot dot-unread' : 'dot'} />
      <text class={m.unread ? 'msg-from msg-bold' : 'msg-from'}>{m.from}</text>
      <text class="msg-time">{m.time}</text>
    </view>
    <text class="msg-subject">{m.subject}</text>
    <text class="msg-preview">{m.preview}</text>
    <view class="msg-tags">
      <text class="tag">{m.tag}</text>
      @if (m.flagged) {
        <text class="tag tag-flag">Flagged</text>
      }
    </view>
  </view>
}

function Reader() @{
  <view accessibilityRole="article" class="reader" aria-label="Message">
    <text accessibilityRole="heading" aria-level={2} class="r-subject">{OPEN.subject}</text>
    <view class="r-meta">
      <view class="avatar"><text class="avatar-letter">M</text></view>
      <view class="r-who">
        <text class="r-from"><text class="msg-bold">{OPEN.from}</text>{' '}<text class="r-addr">{'<' + OPEN.address + '>'}</text></text>
        <text class="r-to">{'To: ' + OPEN.to + ' · ' + OPEN.date}</text>
      </view>
    </view>
    @for (const p of OPEN.paragraphs; key p) {
      <text class="r-p">{p}</text>
    }
    <text class="r-p">The three changes I would like us to <text class="emphasis">commit to</text> for next quarter:</text>
    <view role="list" class="r-list">
      @for (const p of POINTS; key p.n) {
        <view role="listitem" class="r-li"><text class="r-n">{p.n + '.'}</text><text class="r-t">{p.text}</text></view>
      }
    </view>
    <text class="r-p">Numbers are from the <text class="code">retention_weekly</text> dashboard, filtered to <text class="msg-bold">new accounts</text> only. {OPEN.closing}</text>
    <text class="r-p">Thanks,<text style={{ whiteSpace: 'pre' }}>{'\n'}</text>{OPEN.sign}</text>
    <view class="files">
      @for (const f of OPEN.attachments; key f.name) {
        <view class="file">
          <view class="file-icon"><text class="file-ext">{f.name.split('.').pop().toUpperCase()}</text></view>
          <view class="file-body">
            <text class="file-name">{f.name}</text>
            <text class="file-size">{f.size}</text>
          </view>
        </view>
      }
    </view>
    <view class="actions">
      <view class="btn btn-primary" role="button"><text>Reply</text></view>
      <view class="btn" role="button"><text>Forward</text></view>
      <view class="btn" role="button"><text>Archive</text></view>
    </view>
  </view>
}

// No primitive draws a radio: a Pressable has the role and the state, and the views in it draw the ring.
function Radio(props) @{
  <Pressable class="radio" accessibilityRole="radio" accessibilityLabel={props.label} accessibilityState={{ checked: props.checked }} onPress={props.onSelect}>
    <view class={props.checked ? 'ring ring-on' : 'ring'}>
      <view class={props.checked ? 'ring-dot ring-dot-on' : 'ring-dot'} />
    </view>
    <text>{props.label}</text>
  </Pressable>
}

function Settings() @{
  const [name, setName] = useState('Alex Moreau');
  const [sig, setSig] = useState('Alex Moreau, Product');
  const [density, setDensity] = useState('comfortable');
  const [preview, setPreview] = useState('2');
  const [notify, setNotify] = useState(true);
  const [sounds, setSounds] = useState(false);
  <view class="settings" aria-label="Settings">
    <view class="group">
      <text accessibilityRole="heading" aria-level={2} class="g-title">Account</text>
      <text class="g-desc">How your name and signature appear on the mail you send.</text>
      <view class="field">
        <text class="f-label">Display name</text>
        <input class="input" value={name} aria-label="Display name" onChangeText={setName} />
      </view>
      <view class="field">
        <text class="f-label">Signature</text>
        <input multiline class="input area" value={sig} aria-label="Signature" onChangeText={setSig} />
        <text class="f-help">Added below every new message and reply.</text>
      </view>
    </view>
    <view class="group">
      <text accessibilityRole="heading" aria-level={2} class="g-title">Reading</text>
      <text class="g-desc">The list and the reading pane.</text>
      <view class="field">
        <text class="f-label">Preview lines</text>
        <Picker appearance="native" class="select" selectedValue={preview} accessibilityLabel="Preview lines" onValueChange={setPreview}>
          <Picker.Item value="0" label="None" />
          <Picker.Item value="1" label="1 line" />
          <Picker.Item value="2" label="2 lines" />
          <Picker.Item value="3" label="3 lines" />
        </Picker>
      </view>
      <view class="radios" accessibilityRole="radiogroup" aria-label="Density">
        <text class="f-label">Density</text>
        <Radio label="Compact" checked={density === 'compact'} onSelect={() => setDensity('compact')} />
        <Radio label="Comfortable" checked={density === 'comfortable'} onSelect={() => setDensity('comfortable')} />
      </view>
    </view>
    <view class="group">
      <text accessibilityRole="heading" aria-level={2} class="g-title">Notifications</text>
      <text class="g-desc">When a message arrives while the app is in the background.</text>
      <view class="check"><switch value={notify} onValueChange={setNotify} accessibilityLabel="Show a notification for new mail" /><text>Show a notification for new mail</text></view>
      <view class="check"><switch value={sounds} onValueChange={setSounds} accessibilityLabel="Play a sound" /><text>Play a sound</text></view>
      <text class="g-note">Flagged senders always notify, even in Do Not Disturb.</text>
    </view>
    <view class="actions">
      <view class="btn btn-primary" role="button"><text>Save changes</text></view>
      <view class="btn" role="button"><text>Cancel</text></view>
    </view>
  </view>
}

export function App() @{
  const [view, setView] = useState(DEFAULT_VIEW);
  const [folder, setFolder] = useState('inbox');
  const [selected, setSelected] = useState(1);
  const list = folder === 'flagged' ? MESSAGES.filter((m) => m.flagged) : folder === 'inbox' ? MESSAGES : [];

  <view accessibilityRole="main" class="app">
    <view accessibilityRole="banner" class="top">
      <text accessibilityRole="heading" aria-level={1} class="title">{view === 'settings' ? 'Settings' : 'Mail'}</text>
      <view class="seg">
        <view class={view === 'inbox' ? 'seg-b seg-on' : 'seg-b'} role="button" onClick={() => setView('inbox')}><text>Mail</text></view>
        <view class={view === 'settings' ? 'seg-b seg-on' : 'seg-b'} role="button" onClick={() => setView('settings')}><text>Settings</text></view>
      </view>
    </view>
    @if (view === 'settings') {
      <Settings />
    } @else {
      <>
        <view accessibilityRole="navigation" class="folders" aria-label="Folders">
          @for (const f of FOLDERS; key f.id) {
            <view class={f.id === folder ? 'folder folder-on' : 'folder'} role="button" onClick={() => setFolder(f.id)}>
              <text class="folder-label">{f.label}</text>
              // bake-allow aot-template-program -- parity fixture: an empty folder has no count badge, as in the browser reference
              @if (f.count > 0) {
                <text class="count">{String(f.count)}</text>
              }
            </view>
          }
        </view>
        <view class="split">
          <view class="list-col" aria-label="Messages">
            <text class="list-head">{list.length + ' messages · ' + list.filter((m) => m.unread).length + ' unread'}</text>
            <view role="list" class="list">
              @for (const m of list; key m.id) {
                <Item m={m} selected={selected} onOpen={setSelected} />
              }
            </view>
          </view>
          <Reader />
        </view>
      </>
    }
  </view>
}
