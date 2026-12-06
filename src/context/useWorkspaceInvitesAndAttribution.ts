import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { User } from '@supabase/supabase-js';
import { apiClient } from '../lib/api-client';
import { getStoredAdAttribution, trackWorkspaceSignupConversion } from '../lib/analytics';
import { workspaceRbacClient } from '../lib/workspace-rbac-client';
import { checkIsSuperAdmin } from './AuthContext';

export function useWorkspaceInvitesAndAttribution(params: {
  user: User | null;
  isOwner: boolean;
  isSupportImpersonation: boolean;
  hasAdminAccess: boolean;
  defaultWorkspaceName: string;
  userScope: string;
}): boolean {
  const { user, isOwner, isSupportImpersonation, hasAdminAccess, defaultWorkspaceName, userScope } = params;
  const queryClient = useQueryClient();
  const provisionedUserRef = useRef<string | null>(null);
  const acceptedInvitesUserRef = useRef<string | null>(null);
  const inFlightInvitesUserRef = useRef<string | null>(null);
  const [invitesSettled, setInvitesSettled] = useState(false);

  useEffect(() => {
    if (!user || isOwner || isSupportImpersonation || hasAdminAccess || checkIsSuperAdmin(user)) return;
    if (user.user_metadata?.workspace_id) return;
    if (provisionedUserRef.current === user.id) return;

    provisionedUserRef.current = user.id;
    const wsId = `ws_${user.id.slice(0, 8)}`;
    const attribution = getStoredAdAttribution();
    const provider = String(user.app_metadata?.provider || 'email');

    void apiClient.updateUserProfileWorkspace({
      userId: user.id,
      workspaceId: wsId,
      workspaceName: defaultWorkspaceName,
      acquisitionSource: attribution?.source || 'organic_or_direct',
      gclid: attribution?.gclid || null,
      utmCampaign: attribution?.utmCampaign || null,
      utmTerm: attribution?.utmTerm || null
    });

    trackWorkspaceSignupConversion(provider, attribution, user.id);
  }, [user, isOwner, isSupportImpersonation, hasAdminAccess, defaultWorkspaceName]);

  useEffect(() => {
    if (!user) {
      acceptedInvitesUserRef.current = null;
      inFlightInvitesUserRef.current = null;
      setInvitesSettled(false);
      return;
    }
    if (
      isOwner ||
      isSupportImpersonation ||
      hasAdminAccess ||
      checkIsSuperAdmin(user) ||
      user.user_metadata?.is_guest ||
      acceptedInvitesUserRef.current === user.id
    ) {
      setInvitesSettled(true);
      return;
    }
    if (inFlightInvitesUserRef.current === user.id) return;
    const targetUserId = user.id;
    setInvitesSettled(false);
    inFlightInvitesUserRef.current = targetUserId;
    void workspaceRbacClient
      .acceptPendingInvites()
      .then((res) => {
        if (inFlightInvitesUserRef.current === targetUserId) inFlightInvitesUserRef.current = null;
        acceptedInvitesUserRef.current = targetUserId;
        if (res.acceptedCount > 0) {
          void queryClient.invalidateQueries({ queryKey: ['companies', userScope] });
          void queryClient.invalidateQueries({ queryKey: ['effective-company-role'] });
        }
      })
      .catch(() => {
        if (inFlightInvitesUserRef.current === targetUserId) inFlightInvitesUserRef.current = null;
        acceptedInvitesUserRef.current = null;
      })
      .finally(() => setInvitesSettled(true));
  }, [user, isOwner, isSupportImpersonation, hasAdminAccess, queryClient, userScope]);

  return invitesSettled;
}
