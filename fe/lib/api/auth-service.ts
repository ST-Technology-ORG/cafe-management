import apiClient from './api-client';
import { AuthResponse, CodeNeeded, LoginCredentials, SignupData, User } from '../types';

export const authService = {
    async login(credentials: LoginCredentials): Promise<AuthResponse | CodeNeeded> {
        const response = await apiClient.post<AuthResponse | CodeNeeded>('/auth/login', credentials);
        return response.data;
    },

    async loginWithCode(challenge: string, code: string): Promise<AuthResponse> {
        const response = await apiClient.post<AuthResponse>('/auth/login/code', { challenge, code });
        return response.data;
    },

    async register(data: SignupData): Promise<AuthResponse> {
        const response = await apiClient.post<AuthResponse>('/auth/register', data);
        return response.data;
    },

    async forgotPassword(email: string): Promise<void> {
        await apiClient.post('/auth/forgot-password', { email });
    },

    async resetPassword(token: string, password: string): Promise<void> {
        await apiClient.post('/auth/reset-password', { token, password });
    },

    async getMe(): Promise<User> {
        const response = await apiClient.get<User>('/auth/me');
        return response.data;
    },
};
