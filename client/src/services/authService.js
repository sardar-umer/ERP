import api from './api';

export const authService = {
  // Login user
  login: async (credentials) => {
    return api.post('/auth/login', credentials);
  },

  // Register user
  register: async (userData) => {
    return api.post('/auth/register', userData);
  },

  // Get current user profile
  getProfile: async () => {
    return api.get('/auth/me');
  },

  // Refresh JWT token
  refreshToken: async () => {
    return api.post('/auth/refresh-token');
  },

  // Update user profile
  updateProfile: async (profileData) => {
    return api.put('/auth/profile', profileData);
  },

  // Change password
  changePassword: async (passwordData) => {
    return api.put('/auth/change-password', passwordData);
  },

  uploadDigitalSignature: async (file) => {
    const formData = new FormData();
    formData.append('digitalSignature', file);
    return api.post('/auth/upload-digital-signature', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },

  uploadApprovalStamp: async (file) => {
    const formData = new FormData();
    formData.append('approvalStamp', file);
    return api.post('/auth/upload-approval-stamp', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },

  // Forgot password
  forgotPassword: async (email) => {
    return api.post('/auth/forgot-password', { email });
  },

  // Logout user
  logout: async () => {
    return api.post('/auth/logout');
  },

  // Admin: Get all users
  getUsers: async (params = {}) => {
    return api.get('/auth/users', { params });
  },

  // Admin: Create user
  createUser: async (userData) => {
    return api.post('/auth/users', userData);
  },

  // Admin: Get user by ID
  getUser: async (userId) => {
    return api.get(`/auth/users/${userId}`);
  },

  // Admin: Update user
  updateUser: async (userId, userData) => {
    return api.put(`/auth/users/${userId}`, userData);
  },

  linkUserEmployee: async (userId, employeeDocId) => {
    return api.patch(`/auth/users/${userId}/link-employee`, { employee: employeeDocId });
  },

  unlinkUserEmployee: async (userId) => {
    return api.patch(`/auth/users/${userId}/link-employee`, { unlink: true });
  },

  // Admin: Update user role
  updateUserRole: async (userId, role) => {
    return api.patch(`/auth/users/${userId}/role`, { role });
  },

  // Developer / super_admin only: set a new password for any user
  resetUserPassword: async (userId, newPassword) => {
    return api.put(`/auth/users/${userId}/password`, { newPassword });
  },

  // Admin: Update user status
  updateUserStatus: async (userId, isActive) => {
    return api.patch(`/auth/users/${userId}/status`, { isActive });
  },

  // Admin: Delete user
  deleteUser: async (userId) => {
    return api.delete(`/auth/users/${userId}`);
  },

  // Admin: Get online users
  getOnlineUsers: async (params = {}) => {
    return api.get('/auth/users-online', { params });
  }
};

export default api; 