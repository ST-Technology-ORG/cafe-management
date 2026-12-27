import type { Permission } from '@/lib/api/settings-service';
import { useAuthStore } from '@/lib/store/auth-store';
import { User } from '@/lib/types';

/** Hides what someone may not do. The server has the final say. */
export const userCan = (user: Pick<User, 'permissions'> | null | undefined, permission: Permission) => !user?.permissions || user.permissions.includes(permission);

export const useCan = (permission: Permission) => useAuthStore((state) => userCan(state.user, permission));
