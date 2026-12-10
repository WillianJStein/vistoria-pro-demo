import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Building2, KeyRound, User, ArrowRight, Clock } from 'lucide-react';
import { motion } from 'framer-motion';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { login } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sessionExpiredMsg, setSessionExpiredMsg] = useState<string | null>(null);

  useEffect(() => {
    try {
      const msg = sessionStorage.getItem('@vistoria:session_expired_msg');
      if (msg) {
        setSessionExpiredMsg(msg);
        sessionStorage.removeItem('@vistoria:session_expired_msg');
      }
    } catch {}
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    
    try {
      const response = await fetch('/api/auth/login/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: email,
          password: password
        })
      });

      if (!response.ok) {
        throw new Error('Credenciais inválidas');
      }

      const data = await response.json();
      
      login(data.access, data.refresh, data.user);
      
      if (data.user.role === 'admin') {
        navigate('/admin');
      } else {
        navigate('/dashboard');
      }
    } catch (err: any) {
      setError(err.message || 'Erro ao conectar no servidor');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex flex-col justify-center py-12 sm:px-6 lg:px-8 font-sans transition-colors duration-200">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <motion.div 
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex justify-center"
        >
          <div className="w-16 h-16 bg-brand-500 rounded-3xl flex items-center justify-center text-white shadow-2xl shadow-brand-500/30">
            <Building2 size={32} />
          </div>
        </motion.div>
        <motion.h2 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.1 }}
          className="mt-6 text-center text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tight"
        >
          Acesso ao Sistema
        </motion.h2>
        <motion.p 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.2 }}
          className="mt-2 text-center text-sm text-neutral-500 dark:text-neutral-400 font-medium"
        >
          Plataforma de Vistorias Inteligentes
        </motion.p>
      </div>

      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3 }}
        className="mt-8 sm:mx-auto sm:w-full sm:max-w-md"
      >
        <div className="bg-white dark:bg-neutral-900 py-8 px-4 shadow-xl shadow-neutral-200/50 dark:shadow-none sm:rounded-3xl sm:px-10 border border-neutral-100 dark:border-neutral-800">
          <form className="space-y-6" onSubmit={handleLogin}>
            <div>
              <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest mb-2">
                Usuário ou E-mail
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-neutral-400">
                  <User size={18} />
                </div>
                <input
                  type="text"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="block w-full pl-11 pr-3 py-3 border border-neutral-200 dark:border-neutral-800 rounded-2xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white sm:text-sm font-medium transition-all"
                  placeholder="admin ou seu@email.com"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest mb-2">
                Senha
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-neutral-400">
                  <KeyRound size={18} />
                </div>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="block w-full pl-11 pr-3 py-3 border border-neutral-200 dark:border-neutral-800 rounded-2xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white sm:text-sm font-medium transition-all"
                  placeholder="••••••••"
                />
              </div>
            </div>

            {sessionExpiredMsg && (
              <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 p-3 rounded-xl text-sm font-medium text-center flex items-center justify-center gap-2">
                <Clock size={16} className="text-amber-600 dark:text-amber-400 shrink-0" />
                <span>{sessionExpiredMsg}</span>
              </div>
            )}

            {error && (
              <div className="bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 p-3 rounded-xl text-sm font-bold text-center">
                {error}
              </div>
            )}
            
            <button
              type="submit"
              disabled={loading}
              className="w-full flex justify-center items-center gap-2 py-3.5 px-4 border border-transparent rounded-2xl shadow-lg shadow-brand-500/25 text-sm font-bold text-white bg-brand-500 hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-brand-500 transition-all uppercase tracking-widest disabled:opacity-70 disabled:cursor-wait"
            >
              {loading ? 'Entrando...' : 'Entrar'} <ArrowRight size={16} />
            </button>
          </form>

          {/* Dica Temporária de Teste */}
          <div className="mt-8 pt-6 border-t border-neutral-100 dark:border-neutral-800 text-center">
            <p className="text-[10px] text-neutral-400 uppercase tracking-widest font-bold mb-2">Modos de Teste Atuais:</p>
            <div className="flex justify-center gap-4 text-xs font-medium">
              <span className="bg-brand-50 dark:bg-brand-900/20 text-brand-600 dark:text-brand-400 px-3 py-1 rounded-full cursor-pointer hover:bg-brand-100 transition-colors" onClick={() => setEmail('admin@vistoria.com')}>Admin</span>
              <span className="bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 px-3 py-1 rounded-full cursor-pointer hover:bg-neutral-200 transition-colors" onClick={() => setEmail('vistoriador@vistoria.com')}>Vistoriador</span>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
