'use client';

import { useEffect, useRef, useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { PageHeader } from '@/components/operations/ui';
import KitchenBoard from '@/components/orders/KitchenBoard';
import Button from '@/components/ui/Button';
import Toast from '@/components/ui/Toast';
import { orderService } from '@/lib/api/order-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useMoveOrder } from '@/lib/hooks/use-move-order';
import { useAuthStore } from '@/lib/store/auth-store';

export default function KitchenPage() {
    const branchId = useAuthStore((state) => state.selectedBranchId);
    // Each load also stamps the time, so waiting minutes stay in step with the refresh.
    const { data, failed, reload } = useLoad(
        async () => ({ orders: await orderService.getActiveOrders(branchId ?? undefined), now: Date.now() }),
        [branchId],
        15000
    );
    const { move, savingId, error, setError } = useMoveOrder(reload);
    const screen = useRef<HTMLDivElement>(null);
    const [isFull, setIsFull] = useState(false);

    useEffect(() => {
        const update = () => setIsFull(Boolean(document.fullscreenElement));
        document.addEventListener('fullscreenchange', update);
        return () => document.removeEventListener('fullscreenchange', update);
    }, []);

    const toggleFull = () => void (document.fullscreenElement ? document.exitFullscreen() : screen.current?.requestFullscreen?.())?.catch(() => setError('Full screen is not available here'));

    return (
        <div ref={screen} className={isFull ? 'overflow-y-auto bg-[#f5f7f9] p-5' : undefined}>
            <Toast message={error} type="error" isVisible={Boolean(error)} onClose={() => setError('')} />
            <PageHeader title="Kitchen" description="Live orders, oldest first. Refreshes every 15 seconds.">
                <Button size="sm" variant="outline" onClick={toggleFull}>{isFull ? 'Exit full screen' : 'Full screen'}</Button>
            </PageHeader>
            {data && failed && <p role="alert" className="mb-4 rounded-lg bg-[#fff0c2] px-4 py-3 text-sm text-[#6e4a00]">Connection lost. These orders may be out of date.</p>}
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : (
                <KitchenBoard orders={data.orders} now={data.now} savingId={savingId} onMove={(order, status) => void move(order, status)} />
            )}
        </div>
    );
}
