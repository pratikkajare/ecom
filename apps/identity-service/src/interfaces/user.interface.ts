export interface User {
  id: string;
  email: string;
  name: string;
  role: 'customer' | 'admin';
}

export interface UserWithPassword extends User {
  passwordHash: string;
}

export interface UserSession {
  user: User;
  token: string;
}
