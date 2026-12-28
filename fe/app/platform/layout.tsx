import type { Metadata } from 'next';
import PlatformShell from '@/components/platform/PlatformShell';
import ProtectedRoute from '@/components/ProtectedRoute';

export const metadata: Metadata = { title: 'Platform' };

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
    return (
        <ProtectedRoute platform>
            <PlatformShell>{children}</PlatformShell>
        </ProtectedRoute>
    );
}
