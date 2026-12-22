import { KeyboardAwareScrollView, Pressable, Text, View } from '@bake-native/octane';
import { Picker } from '@bake-native/octane/ui';
import { useEffect, useState } from 'octane';
import { Accordion, AccordionItem } from './ui/accordion.tsrx';
import { Alert, AlertDescription, AlertTitle } from './ui/alert.tsrx';
import { Anchor, useAnchor } from './ui/anchor.tsrx';
import { Avatar, AvatarFallback } from './ui/avatar.tsrx';
import { Badge } from './ui/badge.tsrx';
import { Breadcrumb } from './ui/breadcrumb.tsrx';
import { Button, buttonVariants } from './ui/button.tsrx';
import { Calendar, monthName } from './ui/calendar.tsrx';
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './ui/card.tsrx';
import { Checkbox } from './ui/checkbox.tsrx';
import { Collapsible } from './ui/collapsible.tsrx';
import { Command } from './ui/command.tsrx';
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog.tsrx';
import { DropdownMenu, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut } from './ui/dropdown-menu.tsrx';
import { Input } from './ui/input.tsrx';
import { Kbd } from './ui/kbd.tsrx';
import { Label } from './ui/label.tsrx';
import { NativeSelect } from './ui/native-select.tsrx';
import { Pagination } from './ui/pagination.tsrx';
import { Popover, PopoverDescription, PopoverHeader, PopoverTitle } from './ui/popover.tsrx';
import { Progress } from './ui/progress.tsrx';
import { RadioGroup, RadioGroupItem } from './ui/radio-group.tsrx';
import { Separator } from './ui/separator.tsrx';
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from './ui/sheet.tsrx';
import { Skeleton } from './ui/skeleton.tsrx';
import { Slider } from './ui/slider.tsrx';
import { Toaster } from './ui/sonner.tsrx';
import { Switch } from './ui/switch.tsrx';
import { Table, TableCell, TableHead, TableRow } from './ui/table.tsrx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs.tsrx';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group.tsrx';
import { Tooltip } from './ui/tooltip.tsrx';

// A workspace settings screen built from shadcn/ui components (src/ui: @octanejs/shadcn installed
// as source), styled by Tailwind v4 (tailwind.css -> tailwind.ts -> src/styles.css). Light and
// dark follow the system appearance.
//
// Responsive by width (@media on tailwind.css's breakpoints; see the note there):
//   < 40rem  phone: one column; the sections open in a side sheet from the menu button;
//   >= 40rem a foldable's inner screen upright or a small tablet: two columns of cards;
//   >= 52rem an unfolded foldable on its side, a tablet or a desktop: a sidebar with the workspace, sections
//            and the trial notice, and the cards in a two-column grid.
//

const WEB = import.meta.env.BAKE_TARGET === 'web';

const MEMBERS = [
  { initials: 'MK', name: 'Mina Kim', email: 'mina@acme.dev', role: 'Owner' },
  { initials: 'JP', name: 'Jae Park', email: 'jae@acme.dev', role: 'Admin' },
  { initials: 'SL', name: 'Sora Lee', email: 'sora@acme.dev', role: 'Member' },
  { initials: 'DH', name: 'Dan Han', email: 'dan@acme.dev', role: 'Member' },
];

const SECTIONS = ['General', 'Members', 'Billing', 'Integrations'];

const PLANS = [
  { id: 'hobby', name: 'Hobby', note: 'One project, community support', monthly: 0 },
  { id: 'pro', name: 'Pro', note: 'Unlimited projects, email support', monthly: 20 },
  { id: 'team', name: 'Team', note: 'SSO, audit log, priority support', monthly: 48 },
];

const ACTIVITY = [
  { id: 'a1', event: 'Jae Park changed the billing email', who: 'Jae Park', when: '2 min ago' },
  { id: 'a2', event: 'Sora Lee joined the workspace', who: 'Sora Lee', when: '1 h ago' },
  { id: 'a3', event: 'API key "ci-deploy" created', who: 'Mina Kim', when: '3 h ago' },
  { id: 'a4', event: 'Plan renewed: Pro, 10 seats', who: 'System', when: 'Yesterday' },
  { id: 'a5', event: 'Dan Han enabled two-factor sign-in', who: 'Dan Han', when: 'Yesterday' },
  { id: 'a6', event: 'Slack integration connected', who: 'Jae Park', when: 'Nov 24' },
  { id: 'a7', event: 'Mina Kim exported members (CSV)', who: 'Mina Kim', when: 'Nov 22' },
  { id: 'a8', event: 'Storage limit raised to 10 GB', who: 'System', when: 'Nov 20' },
  { id: 'a9', event: 'Workspace renamed to Acme', who: 'Mina Kim', when: 'Nov 18' },
  { id: 'a10', event: 'Webhook "deploys" disabled', who: 'Jae Park', when: 'Nov 15' },
  { id: 'a11', event: 'Dan Han joined the workspace', who: 'Dan Han', when: 'Nov 12' },
  { id: 'a12', event: 'Workspace created', who: 'Mina Kim', when: 'Nov 10' },
];
const PAGE_SIZE = 4;

const FAQ = [
  { id: 'faq-seats', q: 'How are seats billed?', a: 'Each member with access is a seat. Adding seats is billed for the rest of the month; removing one takes effect at renewal.' },
  { id: 'faq-guests', q: 'Do guests count as seats?', a: 'No. Guests can view and comment on shared projects for free, up to 20 per workspace.' },
  { id: 'faq-export', q: 'Can I export our data?', a: 'Yes. Owners can export projects, members and the audit log as CSV or JSON from Settings at any time.' },
];

const ROLES = [
  { id: 'Member', note: 'Can edit projects' },
  { id: 'Admin', note: 'Can also manage members and billing' },
];

const TODAY = { year: 2026, month: 10, day: 28 };

let nextToast = 1;

export function App() @{
  const [tab, setTab] = useState('notifications');
  const [section, setSection] = useState('General');
  const [mentions, setMentions] = useState(true);
  const [comments, setComments] = useState(true);
  const [releases, setReleases] = useState(false);
  const [digest, setDigest] = useState(true);
  const [name, setName] = useState('Mina Kim');
  const [email, setEmail] = useState('mina@acme.dev');
  const [saved, setSaved] = useState(false);

  const [members, setMembers] = useState(MEMBERS);
  const [delivery, setDelivery] = useState(false);
  const [channels, setChannels] = useState(['email', 'push']);
  const [digestDay, setDigestDay] = useState('monday');
  const [pauseUntil, setPauseUntil] = useState(null);
  const [month, setMonth] = useState({ year: TODAY.year, month: TODAY.month });
  const [seats, setSeats] = useState(10);
  const [cycle, setCycle] = useState('monthly');
  const [plan, setPlan] = useState('pro');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [faq, setFaq] = useState('faq-seats');

  // One modal overlay at a time ('invite', 'remove', 'delete', 'sections', 'seats', 'command'),
  // one anchored popup ({ kind, member }) and the tooltip (a member's email).
  const [overlay, setOverlay] = useState('');
  const [popup, setPopup] = useState(null);
  const [tip, setTip] = useState(null);
  const [target, setTarget] = useState(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('Member');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [toasts, setToasts] = useState([]);
  const accountAnchor = useAnchor();
  const pauseAnchor = useAnchor();

  const closeAll = () => {
    setOverlay('');
    setPopup(null);
    setTip(null);
  };
  const open = (kind) => {
    setPopup(null);
    setTip(null);
    if (kind === 'command') {
      setQuery('');
      setActive(0);
    }
    setOverlay(kind);
  };
  const toast = (t) => {
    const id = nextToast++;
    setToasts((list) => [...list.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), 4000);
  };
  const dismiss = (id) => setToasts((list) => list.filter((x) => x.id !== id));

  const onKey = (e) => {
    if (e.key === 'Escape') closeAll();
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault();
      open('command');
    }
  };
  // On the web the page may have nothing focused, so the window listens; on native, keydown
  // bubbles from the focused element to the root (onKeyDown below).
  useEffect(() => {
    if (!WEB) return;
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const goToPage = (n) => {
    setPage(n);
    setLoading(true);
    setTimeout(() => setLoading(false), 600);
  };
  const invite = () => {
    const addr = inviteEmail.trim() || 'new.member@acme.dev';
    const nm = addr.split('@')[0].replace(/[._-]+/g, ' ');
    const initials = nm.split(' ').filter(Boolean).map((w) => w[0].toUpperCase()).join('').slice(0, 2) || 'NM';
    setMembers((list) => [...list, { initials, name: nm.replace(/\b\w/g, (c) => c.toUpperCase()), email: addr, role: inviteRole }]);
    setInviteEmail('');
    closeAll();
    toast({ title: 'Invitation sent', description: addr + ' joins as ' + inviteRole.toLowerCase() + '.' });
  };
  const removeMember = () => {
    const m = target;
    setMembers((list) => list.filter((x) => x.email !== m.email));
    closeAll();
    toast({ title: m.name + ' removed', description: 'They lose access right away.', tone: 'destructive', action: { label: 'Undo', onClick: () => setMembers((list) => [...list, m]) } });
  };
  const setRole = (m, role) => {
    setMembers((list) => list.map((x) => (x.email === m.email ? { ...x, role } : x)));
    setPopup(null);
    toast({ title: m.name + ' is now ' + (role === 'Admin' ? 'an admin' : 'a member') });
  };

  const price = (p) => (cycle === 'yearly' ? Math.round(p.monthly * 10) : p.monthly);
  const unit = cycle === 'yearly' ? '/yr' : '/mo';
  const rows = ACTIVITY.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pages = Math.ceil(ACTIVITY.length / PAGE_SIZE);
  const commands = [
    { heading: 'Navigate', items: SECTIONS.map((s) => ({ id: 'go-' + s, label: 'Go to ' + s, keywords: 'section', run: () => setSection(s) })) },
    {
      heading: 'Actions',
      items: [
        { id: 'invite', label: 'Invite people', keywords: 'member add', shortcut: '⌘I', run: () => open('invite') },
        { id: 'seats', label: 'Buy seats', keywords: 'billing plan', run: () => open('seats') },
        { id: 'account', label: 'Edit profile', keywords: 'name email account', run: () => setTab('account') },
        { id: 'notify', label: 'Notification settings', keywords: 'email digest', run: () => setTab('notifications') },
      ],
    },
  ];

  <View class="relative" style={{ height: '100dvh' }} onKeyDown={onKey}>
    <KeyboardAwareScrollView bottomOffset={96}>
    <View accessibilityRole="main" class="mx-auto flex w-full max-w-md flex-col gap-4 px-4 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+1.5rem)] sm:max-w-3xl sm:gap-5 sm:px-6 lg:max-w-6xl lg:flex-row lg:items-start lg:gap-8 lg:px-8 lg:pt-[calc(env(safe-area-inset-top)+2rem)]">
      <View accessibilityRole="complementary" class="flex flex-col gap-4 lg:w-60 lg:shrink-0 lg:gap-6">
        <View accessibilityRole="banner" class="flex flex-row items-center gap-3">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open sections"
            accessibilityState={{ expanded: overlay === 'sections' }}
            class="flex flex-row size-8 shrink-0 items-center justify-center rounded-lg border border-border lg:hidden"
            onPress={() => open('sections')}
          >
            <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 6h16" />
              <path d="M4 12h16" />
              <path d="M4 18h16" />
            </svg>
          </Pressable>
          <Sheet open={overlay === 'sections'} side="left" onOpenChange={closeAll} aria-labelledby="sections-title">
            <SheetHeader>
              <SheetTitle id="sections-title">Acme Workspace</SheetTitle>
              <SheetDescription>Settings sections</SheetDescription>
            </SheetHeader>
            <View accessibilityRole="navigation" accessibilityLabel="Sections" class="flex flex-col gap-1 px-2">
              @for (const s of SECTIONS; key s) {
                <SectionLink name={s} current={s === section} onSelect={() => { setSection(s); closeAll(); }} />
              }
            </View>
            <SheetFooter>
              <TrialAlert />
            </SheetFooter>
          </Sheet>
          <Anchor anchor={accountAnchor} label="Account menu" expanded={popup?.kind === 'account'} class="rounded-full" onClick={() => { setTip(null); setPopup((p) => (p?.kind === 'account' ? null : { kind: 'account' })); }}>
              <Avatar size="lg">
                <AvatarFallback class="font-medium text-foreground">MK</AvatarFallback>
              </Avatar>
          </Anchor>
          <DropdownMenu open={popup?.kind === 'account'} anchor={accountAnchor} align="end" class="w-56" aria-label="Account" onOpenChange={() => setPopup(null)}>
            <DropdownMenuLabel>{name}</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => { setPopup(null); setTab('account'); }}>Profile</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { setPopup(null); setSection('Billing'); }}>Billing</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => open('command')}>
              Command palette
              <DropdownMenuShortcut>⌘K</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => { setPopup(null); toast({ title: 'Signed out', description: 'See you soon, ' + name.split(' ')[0] + '.' }); }}>Sign out</DropdownMenuItem>
          </DropdownMenu>
          <View class="flex min-w-0 flex-1 flex-col gap-0.5">
            <View class="text-base leading-snug font-semibold tracking-tight">Acme Workspace</View>
            <View class="text-xs text-muted-foreground">{email}</View>
          </View>
          <Badge variant="secondary">{PLANS.find((p) => p.id === plan).name}</Badge>
        </View>

        <Pressable accessibilityRole="button" accessibilityLabel="Search settings, open command palette" aria-haspopup="dialog" class="flex flex-row h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm text-muted-foreground" onPress={() => open('command')}>
          <svg class="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <Text class="flex-1">Search settings…</Text>
          <Kbd>⌘K</Kbd>
        </Pressable>
        <Dialog open={overlay === 'command'} class="top-[calc(env(safe-area-inset-top)+4rem)] bottom-auto max-w-md gap-0 overflow-hidden p-0" onOpenChange={closeAll} aria-label="Command palette">
          <Command
            groups={commands}
            query={query}
            active={active}
            onQueryChange={(v) => { setQuery(v); setActive(0); }}
            onActiveChange={setActive}
            onRun={(it) => { closeAll(); it.run(); }}
          />
        </Dialog>

        <View accessibilityRole="navigation" accessibilityLabel="Sections" class="hidden flex-col gap-1 lg:flex">
          @for (const s of SECTIONS; key s) {
            <SectionLink name={s} current={s === section} onSelect={() => setSection(s)} />
          }
        </View>

        <View class="hidden flex-col gap-3 lg:flex">
          <TrialAlert />
          <Button class="w-full" onClick={() => open('seats')}>Upgrade plan</Button>
          <Button variant="secondary" class="w-full" onClick={() => open('invite')}>Invite people</Button>
        </View>
      </View>

      <View class="workspace-cards flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:gap-5 lg:min-w-0 lg:flex-1 lg:gap-6">
        <View class="flex flex-col gap-1 wide-card w-full">
          <Breadcrumb items={['Acme', 'Settings', section]} onNavigate={(i) => { if (i === 1) setSection('General'); }} />
          <View class="text-xl font-semibold tracking-tight lg:text-2xl">{section}</View>
          <View class="text-sm text-muted-foreground">Manage notifications, your profile, usage and the people in Acme.</View>
        </View>

        <Tabs class="workspace-card">
          <TabsList class="w-full">
            <TabsTrigger active={tab === 'notifications'} onClick={() => setTab('notifications')}>Notifications</TabsTrigger>
            <TabsTrigger active={tab === 'account'} onClick={() => setTab('account')}>Account</TabsTrigger>
          </TabsList>

          @if (tab === 'notifications') {
            <TabsContent>
              <Card footer>
                <CardHeader>
                  <CardTitle>Notifications</CardTitle>
                  <CardDescription>Choose what reaches your inbox.</CardDescription>
                </CardHeader>
                <CardContent class="flex flex-col gap-3">
                  <SettingRow title="Mentions" note="When someone @mentions you" checked={mentions} onChange={setMentions} />
                  <Separator />
                  <SettingRow title="Comments" note="Replies on threads you follow" checked={comments} onChange={setComments} />
                  <Separator />
                  <SettingRow title="Product updates" note="New features, once a month" checked={releases} onChange={setReleases} />
                  <Separator />
                  <Collapsible title="Delivery" open={delivery} onToggle={() => setDelivery(!delivery)}>
                    <View class="flex flex-col gap-2">
                      <View class="text-xs text-muted-foreground">Channels</View>
                      <ToggleGroup aria-label="Channels">
                        @for (const c of [{ id: 'email', label: 'Email' }, { id: 'push', label: 'Push' }, { id: 'slack', label: 'Slack' }]; key c.id) {
                          <ToggleGroupItem
                            pressed={channels.includes(c.id)}
                            onClick={() => setChannels(channels.includes(c.id) ? channels.filter((x) => x !== c.id) : [...channels, c.id])}
                          >
                            {c.label}
                          </ToggleGroupItem>
                        }
                      </ToggleGroup>
                    </View>
                    <View class="flex flex-row items-center justify-between gap-4">
                      <View class="text-sm">Digest day</View>
                      <NativeSelect aria-label="Digest day" class="w-36" value={digestDay} onValueChange={setDigestDay}>
                        <Picker.Item value="monday" label="Monday" />
                        <Picker.Item value="wednesday" label="Wednesday" />
                        <Picker.Item value="friday" label="Friday" />
                      </NativeSelect>
                    </View>
                    <View class="flex flex-row items-center justify-between gap-4">
                      <View class="text-sm">Pause until</View>
                      <Anchor anchor={pauseAnchor} class={buttonVariants({ variant: 'outline', class: 'w-36 justify-start' })} onClick={() => setPopup((p) => (p?.kind === 'pause' ? null : { kind: 'pause' }))}>
                        {pauseUntil ? monthName(pauseUntil.month).slice(0, 3) + ' ' + pauseUntil.day + ', ' + pauseUntil.year : 'Pick a date'}
                      </Anchor>
                      <Popover open={popup?.kind === 'pause'} anchor={pauseAnchor} align="end" class="w-auto" aria-label="Pause notifications until" onOpenChange={() => setPopup(null)}>
                        <PopoverHeader>
                          <PopoverTitle>Pause until</PopoverTitle>
                          <PopoverDescription>Notifications resume that morning.</PopoverDescription>
                        </PopoverHeader>
                        <Calendar
                          month={month}
                          today={TODAY}
                          selected={pauseUntil}
                          onMonthChange={setMonth}
                          onSelect={(d) => { setPauseUntil(d); setPopup(null); toast({ title: 'Notifications paused', description: 'Until ' + monthName(d.month) + ' ' + d.day + '.' }); }}
                        />
                      </Popover>
                    </View>
                  </Collapsible>
                </CardContent>
                <CardFooter class="gap-2">
                  <Checkbox aria-label="Weekly digest" checked={digest} onCheckedChange={setDigest} />
                  <View class="text-sm">Send me a weekly digest</View>
                </CardFooter>
              </Card>
            </TabsContent>
          } @else {
            <TabsContent>
              <Card footer>
                <CardHeader>
                  <CardTitle>Profile</CardTitle>
                  <CardDescription>How others see you in the workspace.</CardDescription>
                </CardHeader>
                <CardContent class="flex flex-col gap-4">
                  <Label class="flex-col items-stretch gap-2">
                    Name
                    <Input aria-label="Name" value={name} onChangeText={(text) => { setName(text); setSaved(false); }} />
                  </Label>
                  <Label class="flex-col items-stretch gap-2">
                    Email
                    <Input aria-label="Email" type="email" value={email} onChangeText={(text) => { setEmail(text); setSaved(false); }} />
                  </Label>
                </CardContent>
                <CardFooter class="justify-end gap-2">
                  @if (saved) {
                    <Badge variant="outline" class="mr-auto">Saved</Badge>
                  }
                  <Button variant="outline" onClick={() => { setName('Mina Kim'); setEmail('mina@acme.dev'); setSaved(false); }}>Reset</Button>
                  <Button onClick={() => { setSaved(true); toast({ title: 'Profile saved', description: 'Your name and email are updated.' }); }}>Save changes</Button>
                </CardFooter>
              </Card>
            </TabsContent>
          }
        </Tabs>

        <Card>
          <CardHeader action>
            <CardTitle>Usage</CardTitle>
            <CardDescription>Resets on December 1</CardDescription>
            <CardAction>
              <Badge variant="outline">{members.length + ' of ' + seats + ' seats'}</Badge>
            </CardAction>
          </CardHeader>
          <CardContent class="flex flex-col gap-4">
            <Meter label="Storage" value="6.8 of 10 GB" pct={68} />
            <Meter label="API requests" value="42,180 of 100k" pct={42} />
            <View class="flex flex-col gap-3">
              <View class="flex flex-row items-center justify-between text-sm">
                <Text class="font-medium">Seat limit</Text>
                <Text class="text-muted-foreground">{seats + ' seats'}</Text>
              </View>
              <Slider aria-label="Seat limit" min={5} max={50} value={seats} valueText={seats + ' seats'} onValueChange={setSeats} />
              <Button variant="outline" onClick={() => open('seats')}>Review seat change</Button>
              <Sheet open={overlay === 'seats'} side="bottom" onOpenChange={closeAll} aria-labelledby="seats-title" aria-describedby="seats-desc">
                <SheetHeader>
                  <SheetTitle id="seats-title">Change seats</SheetTitle>
                  <SheetDescription id="seats-desc">{'From 10 to ' + seats + ' seats on the ' + PLANS.find((p) => p.id === plan).name + ' plan.'}</SheetDescription>
                </SheetHeader>
                <View class="flex flex-col gap-3 px-4">
                  {/* A stepper, not the Slider: on iOS the Slider inside this fixed sheet took no presses. */}
                  <View accessibilityRole="group" accessibilityLabel="Seats" class="flex flex-row items-center justify-between gap-3">
                    <Button variant="outline" size="icon" aria-label="Fewer seats" disabled={seats <= 5} onClick={() => setSeats(Math.max(5, seats - 1))}>−</Button>
                    <View aria-live="polite" class="text-2xl font-semibold tracking-tight">{String(seats)}</View>
                    <Button variant="outline" size="icon" aria-label="More seats" disabled={seats >= 50} onClick={() => setSeats(Math.min(50, seats + 1))}>+</Button>
                  </View>
                  <View class="flex flex-row items-center justify-between text-sm">
                    <Text class="text-muted-foreground">{seats + ' seats × $12'}</Text>
                    <Text class="font-medium">{'$' + seats * 12 + '/mo'}</Text>
                  </View>
                </View>
                <SheetFooter class="sm:flex-row sm:justify-end">
                  <Button variant="outline" onClick={closeAll}>Cancel</Button>
                  <Button onClick={() => { closeAll(); toast({ title: 'Seats updated', description: seats + ' seats from today.' }); }}>{'Update to ' + seats + ' seats'}</Button>
                </SheetFooter>
              </Sheet>
            </View>
          </CardContent>
        </Card>

        <Card>
          <CardHeader action>
            <CardTitle>Members</CardTitle>
            <CardDescription>People with access to Acme.</CardDescription>
            <CardAction>
              <Button variant="outline" size="sm" onClick={() => open('invite')}>Invite</Button>
            </CardAction>
          </CardHeader>
          <CardContent class="flex flex-col gap-3">
            @for (const m of members; key m.email) {
              <MemberRow
                member={m}
                menuOpen={popup?.kind === 'member' && popup.member.email === m.email}
                tip={tip === m.email && !popup}
                onMenu={() => { setTip(null); setPopup((p) => (p?.kind === 'member' && p.member.email === m.email ? null : { kind: 'member', member: m })); }}
                onClose={() => setPopup(null)}
                onHover={(on) => setTip(on ? m.email : null)}
                onRole={() => setRole(m, m.role === 'Admin' ? 'Member' : 'Admin')}
                onCopy={() => { setPopup(null); toast({ title: 'Email copied', description: m.email }); }}
                onRemove={() => { setTarget(m); open('remove'); }}
              />
            }
          <Dialog open={overlay === 'invite'} onOpenChange={closeAll} aria-labelledby="invite-title" aria-describedby="invite-desc">
            <DialogHeader>
              <DialogTitle id="invite-title">Invite to Acme</DialogTitle>
              <DialogDescription id="invite-desc">They get an email with a link to join the workspace.</DialogDescription>
            </DialogHeader>
            <DialogClose onClick={closeAll} />
            <KeyboardAwareScrollView style={{ height: 320, flexGrow: 0 }} contentContainerStyle={{ gap: 16 }}>
              <Label class="flex-col items-stretch gap-2">
                Email
                <Input aria-label="Invite email" type="email" placeholder="name@acme.dev" value={inviteEmail} onChangeText={(text) => setInviteEmail(text)} />
              </Label>
              <View class="flex flex-col gap-2">
                <View class="text-sm font-medium">Role</View>
                <RadioGroup aria-label="Role" class="gap-2">
                  @for (const r of ROLES; key r.id) {
                    <RoleOption role={r} checked={inviteRole === r.id} onSelect={() => setInviteRole(r.id)} />
                  }
                </RadioGroup>
              </View>
              <DialogFooter class="mx-0 mb-0">
                <Button variant="outline" onClick={closeAll}>Cancel</Button>
                <Button onClick={invite}>Send invite</Button>
              </DialogFooter>
            </KeyboardAwareScrollView>
          </Dialog>
          <Dialog open={overlay === 'remove'} role="alertdialog" class="max-w-xs sm:max-w-sm" onOpenChange={closeAll} aria-labelledby="remove-title" aria-describedby="remove-desc">
            <DialogHeader>
              <DialogTitle id="remove-title">{'Remove ' + (target?.name ?? '') + '?'}</DialogTitle>
              <DialogDescription id="remove-desc">They lose access to every project in Acme. You can invite them again later.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={closeAll}>Cancel</Button>
              <Button variant="destructive" onClick={removeMember}>Remove</Button>
            </DialogFooter>
          </Dialog>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Plan</CardTitle>
            <CardDescription>{cycle === 'yearly' ? 'Yearly billing: two months free.' : 'Switch plans any time; changes apply at renewal.'}</CardDescription>
          </CardHeader>
          <CardContent class="flex flex-col gap-4">
            <ToggleGroup aria-label="Billing cycle">
              <ToggleGroupItem pressed={cycle === 'monthly'} onClick={() => setCycle('monthly')}>Monthly</ToggleGroupItem>
              <ToggleGroupItem pressed={cycle === 'yearly'} onClick={() => setCycle('yearly')}>Yearly</ToggleGroupItem>
            </ToggleGroup>
            <RadioGroup aria-label="Plan">
              @for (const p of PLANS; key p.id) {
                <PlanOption plan={p} checked={plan === p.id} price={p.monthly === 0 ? 'Free' : '$' + price(p) + unit} onSelect={() => setPlan(p.id)} />
              }
            </RadioGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Questions</CardTitle>
            <CardDescription>About seats, guests and your data.</CardDescription>
          </CardHeader>
          <CardContent>
            <Accordion>
              @for (const f of FAQ; key f.id) {
                <AccordionItem id={f.id} title={f.q} open={faq === f.id} onToggle={() => setFaq(faq === f.id ? '' : f.id)}>
                  {f.a}
                </AccordionItem>
              }
            </Accordion>
          </CardContent>
        </Card>

        <Card class="wide-card w-full">
          <CardHeader action>
            <CardTitle>Activity</CardTitle>
            <CardDescription>{loading ? 'Loading page ' + page + '…' : 'Changes across the workspace, newest first.'}</CardDescription>
            <CardAction>
              <Badge variant="outline">{'Page ' + page + ' of ' + pages}</Badge>
            </CardAction>
          </CardHeader>
          <CardContent class="flex flex-col gap-3">
            <Table aria-label="Activity">
              <TableRow header>
                <TableHead class="flex-1">Event</TableHead>
                <TableHead class="w-28 hidden sm:flex">By</TableHead>
                <TableHead class="w-24 justify-end">When</TableHead>
              </TableRow>
              @if (loading) {
                @for (const r of rows; key r.id) {
                  <TableRow>
                    <TableCell class="flex-1"><Skeleton class="h-4 w-48 max-w-full" /></TableCell>
                    <TableCell class="w-28 hidden sm:flex"><Skeleton class="h-4 w-20" /></TableCell>
                    <TableCell class="w-24 justify-end"><Skeleton class="h-4 w-14" /></TableCell>
                  </TableRow>
                }
              } @else {
                @for (const r of rows; key r.id) {
                  <TableRow>
                    <TableCell class="flex-1"><Text class="truncate">{r.event}</Text></TableCell>
                    <TableCell class="w-28 hidden text-muted-foreground sm:flex">{r.who}</TableCell>
                    <TableCell class="w-24 justify-end text-muted-foreground">{r.when}</TableCell>
                  </TableRow>
                }
              }
            </Table>
            <Pagination page={page} pages={pages} onPageChange={goToPage} />
          </CardContent>
        </Card>

        <Card class="wide-card w-full">
          <CardHeader action>
            <CardTitle>Danger zone</CardTitle>
            <CardDescription>Deleting the workspace removes every project and member.</CardDescription>
            <CardAction>
              <Button variant="destructive" size="sm" onClick={() => open('delete')}>Delete</Button>
            </CardAction>
          </CardHeader>
          <Dialog open={overlay === 'delete'} role="alertdialog" class="max-w-xs sm:max-w-sm" onOpenChange={closeAll} aria-labelledby="delete-title" aria-describedby="delete-desc">
            <DialogHeader>
              <DialogTitle id="delete-title">Delete Acme Workspace?</DialogTitle>
              <DialogDescription id="delete-desc">This permanently deletes 14 projects and removes {members.length} members. It cannot be undone.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={closeAll}>Cancel</Button>
              <Button variant="destructive" onClick={() => { closeAll(); toast({ title: 'Deletion scheduled', description: 'Acme is deleted in 7 days unless you cancel.', tone: 'destructive' }); }}>Delete workspace</Button>
            </DialogFooter>
          </Dialog>
        </Card>

        <View class="flex flex-col gap-4 wide-card w-full lg:hidden">
          <TrialAlert />
          <View class="flex flex-row gap-2">
            <Button variant="secondary" class="flex-1" onClick={() => open('invite')}>Invite people</Button>
            <Button class="flex-1" onClick={() => open('seats')}>Upgrade plan</Button>
          </View>
        </View>
      </View>
    </View>
    </KeyboardAwareScrollView>
    <Toaster toasts={toasts} onDismiss={dismiss} />
  </View>
}

function SectionLink(props) @{
  <Pressable
    aria-current={props.current ? 'page' : undefined}
    class={props.current ? 'flex flex-row h-9 items-center rounded-lg border border-transparent bg-muted px-3 text-left text-sm font-medium text-foreground' : 'flex flex-row h-9 items-center rounded-lg border border-transparent px-3 text-left text-sm text-muted-foreground'}
    onPress={props.onSelect}
  >
    {props.name}
  </Pressable>
}

function PlanOption(props) @{
  const p = props.plan;
  <Pressable
    class={props.checked ? 'flex flex-row items-center gap-3 rounded-lg border border-primary bg-muted/50 p-3' : 'flex flex-row items-center gap-3 rounded-lg border border-border p-3'}
    onPress={props.onSelect}
  >
    <RadioGroupItem aria-label={p.name} checked={props.checked} />
    <View class="flex min-w-0 flex-1 flex-col gap-0.5">
      <View class="text-sm font-medium">{p.name}</View>
      <View class="text-xs text-muted-foreground">{p.note}</View>
    </View>
    <View class="text-sm font-medium">{props.price}</View>
  </Pressable>
}

function RoleOption(props) @{
  <Pressable class="flex flex-row items-center gap-3" onPress={props.onSelect}>
    <RadioGroupItem aria-label={props.role.id} checked={props.checked} />
    <View class="flex flex-col">
      <View class="text-sm">{props.role.id}</View>
      <View class="text-xs text-muted-foreground">{props.role.note}</View>
    </View>
  </Pressable>
}

function SettingRow(props) @{
  <View class="flex flex-row items-center justify-between gap-4">
    <View class="flex flex-col gap-0.5">
      <View class="font-medium">{props.title}</View>
      <View class="text-xs text-muted-foreground">{props.note}</View>
    </View>
    <Switch aria-label={props.title} checked={props.checked} onCheckedChange={props.onChange} />
  </View>
}

function Meter(props) @{
  <View class="flex flex-col gap-2">
    <View class="flex flex-row items-center justify-between text-sm">
      <Text class="font-medium">{props.label}</Text>
      <Text class="text-muted-foreground">{props.value}</Text>
    </View>
    <Progress value={props.pct} />
  </View>
}

function MemberRow(props) @{
  const m = props.member;
  const anchor = useAnchor();
  <View class="relative flex flex-row items-center gap-3">
    <Avatar size="sm">
      <AvatarFallback class="text-foreground">{m.initials}</AvatarFallback>
    </Avatar>
    <View class="flex min-w-0 flex-1 flex-col">
      <View class="text-sm font-medium">{m.name}</View>
      <View class="text-xs text-muted-foreground">{m.email}</View>
    </View>
    <Badge variant={m.role === 'Owner' ? 'secondary' : 'outline'}>{m.role}</Badge>
    <Anchor
      anchor={anchor}
      onClick={props.onMenu}
      onContextMenu={props.onMenu}
      onHover={props.onHover}
      label={'Actions for ' + m.name}
      expanded={props.menuOpen}
      class="size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
    >
        <svg class="size-4" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.75" />
          <circle cx="12" cy="12" r="1.75" />
          <circle cx="19" cy="12" r="1.75" />
        </svg>
    </Anchor>
    <DropdownMenu open={props.menuOpen} anchor={anchor} align="end" class="w-48" aria-label="Member actions" onOpenChange={props.onClose}>
      <DropdownMenuLabel>{m.name}</DropdownMenuLabel>
      <DropdownMenuItem disabled={m.role === 'Owner'} onSelect={props.onRole}>
        {m.role === 'Admin' ? 'Make member' : 'Make admin'}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={props.onCopy}>Copy email</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" disabled={m.role === 'Owner'} onSelect={props.onRemove}>Remove…</DropdownMenuItem>
    </DropdownMenu>
    <Tooltip open={props.tip}>{'Actions for ' + m.name}</Tooltip>
  </View>
}

function TrialAlert() @{
  <Alert icon>
    <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </svg>
    <View class="flex flex-1 flex-col gap-0.5">
      <AlertTitle>Your trial ends in 3 days</AlertTitle>
      <AlertDescription>Add a payment method to keep your seats and history.</AlertDescription>
    </View>
  </Alert>
}
