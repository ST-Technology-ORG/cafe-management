import { useState } from 'react';
import { errorMessage } from '@/lib/api/operations-service';
import { orderService } from '@/lib/api/order-service';
import { Order, OrderStatus } from '@/lib/types';

/** Changes an order's status, then reloads. One change at a time, so a double tap cannot skip a step. */
export function useMoveOrder(reload: () => Promise<void>) {
    const [savingId, setSavingId] = useState<string | null>(null);
    const [error, setError] = useState('');

    const move = async (order: Order, status: OrderStatus) => {
        setSavingId(order.id);
        try {
            await orderService.updateOrderStatus(order.id, status);
        } catch (reason) {
            setError(errorMessage(reason, 'Could not update this order'));
        }
        await reload();
        setSavingId(null);
    };

    return { move, savingId, error, setError };
}
