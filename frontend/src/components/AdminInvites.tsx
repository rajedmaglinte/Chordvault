import { useCallback, useEffect, useState } from 'react';
import { Box, Button, CloseButton, Code, Divider, Group, NativeSelect, Paper, Stack, Switch, Text } from '@mantine/core';
import { SectionTitle } from './SectionTitle';
import { useApi } from '../hooks/useApi';
import { useBusyAction } from '../hooks/useBusyAction';
import { useCopyNotification } from '../hooks/useCopyNotification';
import { useDemo } from '../context/DemoContext';
import { useI18n } from '../context/I18nContext';
import { showStatusNotification as toast } from '../lib/notifications';
import { formatDbDate } from '../lib/format';
import type { AdminConfig, InviteCode, Church } from '../types';
import { useAuth } from '../context/AuthContext';
import { assignableRoles, isSiteOwner, ROLE_LABELS, ROLES } from '../lib/constants';

/** `refreshKey` changes when the admin view reloads, since deleting a user also deletes their pending invites. */
export function AdminInvites({ refreshKey, churches = [] }: { refreshKey?: unknown; churches?: Church[] }) {
  const apiCall = useApi();
  const { demoMode } = useDemo();
  const { t } = useI18n();
  const copyWithFeedback = useCopyNotification(t('admin.codeCopied'));
  const [config, setConfig] = useState<AdminConfig | null>(null);
  const [invites, setInvites] = useState<InviteCode[]>([]);
  const [inviteCode, setInviteCode] = useState('');
  const { busy, run } = useBusyAction();
  const { user } = useAuth();
  const owner = isSiteOwner(user?.role);
  const roles = assignableRoles(user);
  const [inviteRole, setInviteRole] = useState<string>(ROLES.USER);
  const [inviteChurch, setInviteChurch] = useState<string>('');
  // A code for several people (shared in a group chat) and when it stops working.
  const [invitePeople, setInvitePeople] = useState('1');
  const [inviteDays, setInviteDays] = useState('');
  const [created, setCreated] = useState<{ people: number; days: number | null } | null>(null);
  const reusable = inviteRole === ROLES.USER;
  const churchName = (id?: number | null) => churches.find(c => c.id === id)?.name ?? '';
  const disabled = demoMode || busy;
  // Open codes: not used up, not ended, not expired.
  const pending = invites.filter((i) => !i.used_at && !i.expired);

  const loadInvites = useCallback(() => apiCall<InviteCode[]>('GET', '/api/admin/invites').then(setInvites).catch(() => {}), [apiCall]);

  useEffect(() => { loadInvites(); }, [loadInvites, refreshKey]);

  useEffect(() => {
    apiCall<AdminConfig>('GET', '/api/admin/config').then(setConfig).catch(() => {});
  }, [apiCall]);

  const toggleReg = (allowRegistration: boolean) => run(async () => {
    await apiCall('PUT', '/api/admin/config', { allowRegistration });
    setConfig({ allowRegistration });
    toast(allowRegistration ? 'Registration enabled' : 'Registration disabled', 'success');
  });

  const generateInvite = () => run(async () => {
    const people = reusable ? Number(invitePeople) : 1;
    const days = inviteDays ? Number(inviteDays) : null;
    const body: Record<string, unknown> = { role: inviteRole, max_uses: people, expires_in_days: days };
    if (owner && inviteChurch) body.church_id = Number(inviteChurch);
    const data = await apiCall<{ code: string }>('POST', '/api/admin/invites', body);
    setInviteCode(data.code);
    setCreated({ people, days });
    await loadInvites();
  });

  const deleteInvite = (id: number) => run(async () => {
    const res = await apiCall<{ result?: string }>('DELETE', `/api/admin/invites/${id}`);
    toast(res.result === 'ended' ? 'Code ended. Those who joined keep their accounts.' : 'Code deleted', 'success');
    await loadInvites();
  });
  const shareText = (code: string) => `Join our worship team on ChordVault: open ${window.location.origin}, tap Sign in, then "Have an invite code?", and enter: ${code}`;

  return (
    <>
      <SectionTitle>{t('admin.inviteUsers')}</SectionTitle>
      <Paper withBorder bg="var(--surface)" radius="var(--radius)" py={16} px={20} mb={20}>
        {(owner || demoMode) && (
        <Box mb={14}>
          {config && owner && (
            <>
              <Switch mb="sm" label="Open Registration" checked={config.allowRegistration} onChange={(e) => toggleReg(e.target.checked)} disabled={disabled} />
              <Text fz={13} c="dimmed" mt={4}>
                {config.allowRegistration ? 'Anyone can create an account — no email verification, so open to spam. Use invite codes instead.' : 'Registration is closed. Use invite codes to add new users.'}
              </Text>
            </>
          )}
          {demoMode && <Text fz={12} c="dimmed" mt={4}>{t('common.demoDisabled')}</Text>}
        </Box>
        )}
        <Stack gap={14}>{owner && <Divider />}
          <Group gap={12} align="flex-end">
            {roles.length > 1 && (
              <NativeSelect label="Role" size="sm" value={inviteRole} onChange={e => setInviteRole(e.currentTarget.value)} disabled={disabled}
                data={roles.map(r => ({ value: r, label: ROLE_LABELS[r] }))} />
            )}
            <NativeSelect label="People" size="sm" value={reusable ? invitePeople : '1'} onChange={e => setInvitePeople(e.currentTarget.value)}
              disabled={disabled || !reusable} title={reusable ? 'How many people can join with this one code' : 'Admin invites are for one person each'}
              data={[{ value: '1', label: '1 person' }, ...[5, 10, 20, 50, 100].map(n => ({ value: String(n), label: `Up to ${n}` }))]} />
            <NativeSelect label="Expires" size="sm" value={inviteDays} onChange={e => setInviteDays(e.currentTarget.value)} disabled={disabled}
              data={[{ value: '', label: 'Never' }, { value: '1', label: 'In 1 day' }, { value: '3', label: 'In 3 days' }, { value: '7', label: 'In 7 days' }, { value: '30', label: 'In 30 days' }]} />
            {owner && churches.length > 1 && (
              <NativeSelect label="Church" size="sm" value={inviteChurch} onChange={e => setInviteChurch(e.currentTarget.value)} disabled={disabled}
                data={[{ value: '', label: user?.church_name ? `${user.church_name} (yours)` : 'Your church' }, ...churches.filter(c => c.id !== user?.church_id).map(c => ({ value: String(c.id), label: c.name }))]} />
            )}
            <Button onClick={generateInvite} disabled={disabled} title={demoMode ? t('common.demoDisabled') : ''}>{t('admin.generateInvite')}</Button>
          </Group>
          {inviteCode && (
            <Stack gap={6}>
              <Group gap={8}>
                <Code fz={18} fw={600} py={6} px={14} bg="var(--accent-bg)" lts="0.08em" style={{ userSelect: 'all' }}>{inviteCode}</Code>
                <Button variant="default" size="xs" onClick={() => copyWithFeedback(inviteCode)}>{t('admin.copy')}</Button>
                <Button variant="default" size="xs" onClick={() => copyWithFeedback(shareText(inviteCode))}>Copy message</Button>
              </Group>
              {created && (
                <Text fz={13} c="dimmed">
                  {created.people > 1 ? `Up to ${created.people} people can join with this code` : 'One person can join with this code'}
                  {created.days ? `, for ${created.days} day${created.days === 1 ? '' : 's'}.` : '.'}
                  {created.people > 1 ? ' Post it in your team chat.' : ''}
                </Text>
              )}
            </Stack>
          )}
          <Text fz={13} c="dimmed" mt={8}>Make a code and share it: for one person, or for your whole team (People) to post in a group chat. They enter it on the sign-in page under &ldquo;Have an invite code?&rdquo;.</Text>
          {pending.length > 0 && (
            <Stack gap={6} mt={12}><Divider />
              <Text fz={12} c="dimmed" mb={6} tt="uppercase" lts="0.06em" fw={600}>{t('admin.pendingInvites')}</Text>
              {pending.map((inv) => {
                const max = inv.max_uses ?? 1;
                const used = inv.use_count ?? 0;
                return (
                  <Box key={inv.id} mb={4}>
                    <Group gap={8} wrap="wrap">
                      <Text span ff="monospace" fz={13}>{inv.code}</Text>
                      <Text span fz={12} c="dimmed">
                        {max > 1 ? `${used} of ${max} joined` : '1 person'}
                        {inv.expires_at ? ` · expires ${formatDbDate(inv.expires_at)}` : ''}
                        {` · made ${formatDbDate(inv.created_at)}`}
                        {inv.role && inv.role !== ROLES.USER ? ` · ${ROLE_LABELS[inv.role]}` : ''}
                        {owner && (inv.church_name || churchName(inv.church_id)) ? ` · ${inv.church_name || churchName(inv.church_id)}` : ''}
                      </Text>
                      <Button size="compact-xs" variant="subtle" onClick={() => copyWithFeedback(shareText(inv.code))} disabled={disabled}>Copy message</Button>
                      {used > 0
                        ? <Button size="compact-xs" variant="subtle" color="red" onClick={() => deleteInvite(inv.id)} disabled={disabled} title="Stop this code; those who joined keep their accounts">End</Button>
                        : <CloseButton aria-label={t('admin.delete')} onClick={() => deleteInvite(inv.id)} disabled={disabled} />}
                    </Group>
                    {inv.joined && <Text fz={12} c="dimmed">Joined: {inv.joined}</Text>}
                  </Box>
                );
              })}
            </Stack>
          )}
        </Stack>
      </Paper>
    </>
  );
}
