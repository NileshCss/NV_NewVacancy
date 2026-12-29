import useDialogFocus from '../../hooks/useDialogFocus'
import { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { supabase } from '../../services/supabase';

export default function ProfileCompletionModal() {
  const { user, profile, showProfileCompletion, isEditingProfile, markProfileComplete, setIsEditingProfile } = useAuth();
  const toast = useToast();

  const [formData, setFormData] = useState({
    full_name: profile?.full_name || '',
    phone: profile?.phone || '',
    location: profile?.location || '',
    newPassword: '',
    confirmPassword: '',
  });
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState({});
  const [step, setStep] = useState(1);

  // Sync formData when profile changes (e.g. opened for editing)
  useEffect(() => {
    if (isEditingProfile && profile) {
      setFormData({
        full_name: profile.full_name || '',
        phone: profile.phone || '',
        location: profile.location || '',
        newPassword: '',
        confirmPassword: '',
      });
      setStep(1);
      setErrors({});
    }
  }, [isEditingProfile, profile]);

  // Close on Escape when editing profile
  useEffect(() => {
    if (!isEditingProfile) return;
    const onKey = (e) => {
      if (e.key === 'Escape' && !loading) setIsEditingProfile(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isEditingProfile, loading, setIsEditingProfile]);

  const dialog = useDialogFocus(showProfileCompletion || isEditingProfile)
  if (!showProfileCompletion && !isEditingProfile) return null;

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    if (errors[name]) setErrors(prev => ({ ...prev, [name]: '' }));
  };

  const validateStep1 = () => {
    const errs = {};
    if (!formData.full_name.trim()) errs.full_name = 'Name is required';
    if (formData.full_name.trim().length < 2) errs.full_name = 'Enter your full name';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const validateStep2 = () => {
    const errs = {};
    if (formData.newPassword) {
      if (formData.newPassword.length < 8)
        errs.newPassword = 'Password must be at least 8 characters';
      if (formData.newPassword !== formData.confirmPassword)
        errs.confirmPassword = 'Passwords do not match';
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const withTimeout = (promise, ms) => {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Request timed out')), ms))
    ]);
  };

  const handleSaveProfile = async () => {
    if (!validateStep1()) return;
    setLoading(true);
    setErrors({});

    try {
      const updates = {
        full_name: formData.full_name.trim(),
        phone: formData.phone.trim(),
        location: formData.location.trim(),
      };

      // Wrap in a timeout so it never gets stuck forever
      const result = await withTimeout(markProfileComplete(updates), 15000);

      if (!result.success) {
        setErrors({ submit: result.error || 'Failed to save profile' });
        toast(result.error || 'Failed to save profile', 'error');
        setLoading(false);
        return;
      }

      if (formData.newPassword && formData.newPassword === formData.confirmPassword) {
        try {
          const { error } = await withTimeout(supabase.auth.updateUser({ password: formData.newPassword }), 10000);
          if (error) {
            console.error('[ProfileCompletion] Password update error:', error.message);
            toast(error.message, 'error');
          } else {
            toast('Profile and password updated successfully!', 'success');
          }
        } catch (err) {
          console.error('[ProfileCompletion] Password timeout/error:', err.message);
          toast('Password update failed or timed out', 'error');
        }
      } else {
        toast('Profile updated successfully!', 'success');
      }

      // Force close if it didn't unmount naturally
      setIsEditingProfile(false);
    } catch (err) {
      console.error('[ProfileCompletion] Unexpected error:', err);
      setErrors({ submit: err.message || 'An unexpected error occurred' });
      toast('An unexpected error occurred', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSkip = async () => {
    await markProfileComplete({ full_name: formData.full_name || profile?.full_name || '' });
  };

  const handleCancel = () => {
    setIsEditingProfile(false);
  };

  const overlayStyle = {
    position: 'fixed', inset: 0, zIndex: 2000,
    background: 'rgba(15,23,42,0.6)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
  };

  const cardStyle = {
    background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '16px',
    width: '100%', maxWidth: '440px', maxHeight: '90vh', overflowY: 'auto',
    boxShadow: '0 24px 64px rgba(15,23,42,0.35)',
    animation: 'profilePopIn 0.3s cubic-bezier(0.34,1.56,0.64,1)', position: 'relative'
  };

  const inputStyle = {
    width: '100%', background: 'var(--bg-input)', border: '1px solid var(--border)', borderRadius: '10px',
    padding: '11px 14px', color: 'var(--text-primary)', fontSize: '14px', outline: 'none',
    fontFamily: 'inherit', boxSizing: 'border-box', transition: 'border-color 0.15s',
  };

  const labelStyle = { display: 'block', fontSize: '11px', fontWeight: '700', letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '6px' };

  return (
    <>
      <div style={overlayStyle} onClick={() => { if (isEditingProfile && !loading) handleCancel(); }}>
        <div role="dialog" ref={dialog} tabIndex={-1} aria-modal="true" aria-labelledby="profile-modal-title" style={cardStyle} onClick={(e) => e.stopPropagation()}>
          <div style={{ height: '4px', background: 'linear-gradient(90deg,#F97316,#FB923C,#FDBA74)' }} />

          {isEditingProfile && (
            <button type="button" aria-label="Close profile modal" onClick={handleCancel} style={{ position: 'absolute', top: 14, right: 14, width: 32, height: 32, borderRadius: 8, background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>×</button>
          )}

          <div style={{ padding: '24px 24px 0' }}>
            {profile?.avatar_url && (
              <img src={profile.avatar_url} alt="Profile avatar" style={{ width: '52px', height: '52px', borderRadius: '50%', marginBottom: '14px', border: '2px solid var(--border)' }} />
            )}

            <h2 id="profile-modal-title" style={{ color: 'var(--text-primary)', fontSize: '20px', fontWeight: '800', marginBottom: '6px', lineHeight: '1.2' }}>
              {isEditingProfile ? 'Update your profile' : 'Complete your profile'}
            </h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '14px', lineHeight: '1.6', marginBottom: '20px' }}>
              {isEditingProfile
                ? 'Update your personal details and password below.'
                : 'Welcome to NewVacancy! You signed in with Google. Add a few details to set up your profile.'}
            </p>

            <div style={{ display: 'flex', gap: '6px', marginBottom: '20px' }}>
              {[1, 2].map(s => (
                <div key={s} style={{ height: '3px', flex: 1, borderRadius: '2px', background: step >= s ? 'var(--brand)' : 'var(--border)', transition: 'background 0.3s' }} />
              ))}
            </div>
          </div>

          <div style={{ padding: '0 24px 20px' }}>
            {step === 1 && (
              <>
                <div style={{ marginBottom: '14px' }}>
                  <label style={labelStyle}>Full Name <span style={{ color: 'var(--red)' }}>*</span></label>
                  <input name="full_name" value={formData.full_name} onChange={handleChange} placeholder="Your full name" autoFocus style={{ ...inputStyle, borderColor: errors.full_name ? 'var(--red)' : 'var(--border)' }} onFocus={e => e.target.style.borderColor = 'var(--brand)'} onBlur={e => e.target.style.borderColor = errors.full_name ? 'var(--red)' : 'var(--border)'} />
                  {errors.full_name && <p role="alert" style={{ color: 'var(--red)', fontSize: '12px', marginTop: '4px' }}>{errors.full_name}</p>}
                </div>

                <div style={{ marginBottom: '14px' }}>
                  <label style={labelStyle}>Phone Number <span style={{ color: 'var(--text-muted)', textTransform: 'none', letterSpacing: 0 }}>(optional)</span></label>
                  <input name="phone" value={formData.phone} onChange={handleChange} placeholder="+91 98765 43210" style={inputStyle} onFocus={e => e.target.style.borderColor = 'var(--brand)'} onBlur={e => e.target.style.borderColor = 'var(--border)'} />
                </div>

                <div style={{ marginBottom: '20px' }}>
                  <label style={labelStyle}>Location <span style={{ color: 'var(--text-muted)', textTransform: 'none', letterSpacing: 0 }}>(optional)</span></label>
                  <input name="location" value={formData.location} onChange={handleChange} placeholder="e.g. Bengaluru, Karnataka" style={inputStyle} onFocus={e => e.target.style.borderColor = 'var(--brand)'} onBlur={e => e.target.style.borderColor = 'var(--border)'} />
                </div>

                <div style={{ display: 'flex', gap: '10px' }}>
                  <button type="button" onClick={() => { if (validateStep1()) setStep(2); }} style={{ flex: 1, padding: '12px', background: 'linear-gradient(135deg,#F97316,#EA580C)', color: '#fff', border: 'none', borderRadius: '10px', fontSize: '14px', fontWeight: '700', cursor: 'pointer' }}>Next →</button>
                  <button type="button" onClick={handleSaveProfile} disabled={loading} style={{ flex: 1, padding: '12px', background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-secondary)', borderRadius: '10px', fontSize: '13px', fontWeight: '600', cursor: loading ? 'not-allowed' : 'pointer', opacity: loading ? 0.6 : 1 }}>{loading ? 'Saving...' : 'Save & Skip password'}</button>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <div style={{ background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.28)', borderRadius: '10px', padding: '12px 14px', marginBottom: '16px' }}>
                  <p style={{ color: 'var(--text-primary)', fontSize: '13px', lineHeight: '1.6', margin: 0 }}>💡 Set a password so you can also log in with email + password.<br /><span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>You can skip this — Google login will always work.</span></p>
                </div>

                <div style={{ marginBottom: '14px' }}>
                  <label style={labelStyle}>New Password <span style={{ color: 'var(--text-muted)', textTransform: 'none', letterSpacing: 0 }}>(optional)</span></label>
                  <input name="newPassword" type="password" value={formData.newPassword} onChange={handleChange} placeholder="Minimum 8 characters" style={{ ...inputStyle, borderColor: errors.newPassword ? 'var(--red)' : 'var(--border)' }} onFocus={e => e.target.style.borderColor = 'var(--brand)'} onBlur={e => e.target.style.borderColor = errors.newPassword ? 'var(--red)' : 'var(--border)'} />
                  {errors.newPassword && <p role="alert" style={{ color: 'var(--red)', fontSize: '12px', marginTop: '4px' }}>{errors.newPassword}</p>}
                </div>

                <div style={{ marginBottom: '20px' }}>
                  <label style={labelStyle}>Confirm Password</label>
                  <input name="confirmPassword" type="password" value={formData.confirmPassword} onChange={handleChange} placeholder="Repeat your password" style={{ ...inputStyle, borderColor: errors.confirmPassword ? 'var(--red)' : 'var(--border)' }} onFocus={e => e.target.style.borderColor = 'var(--brand)'} onBlur={e => e.target.style.borderColor = errors.confirmPassword ? 'var(--red)' : 'var(--border)'} />
                  {errors.confirmPassword && <p role="alert" style={{ color: 'var(--red)', fontSize: '12px', marginTop: '4px' }}>{errors.confirmPassword}</p>}
                </div>

                {errors.submit && <div role="alert" style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '10px', padding: '10px', color: 'var(--red)', fontSize: '13px', marginBottom: '12px' }}>⚠️ {errors.submit}</div>}

                <div style={{ display: 'flex', gap: '10px' }}>
                  <button type="button" onClick={() => setStep(1)} style={{ padding: '12px 16px', background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-secondary)', borderRadius: '10px', fontSize: '14px', fontWeight: '600', cursor: 'pointer' }}>← Back</button>
                  <button type="button" onClick={() => { if (validateStep2()) handleSaveProfile(); }} disabled={loading} style={{ flex: 1, padding: '12px', background: loading ? '#64748b' : 'linear-gradient(135deg,#10B981,#059669)', color: '#fff', border: 'none', borderRadius: '10px', fontSize: '14px', fontWeight: '700', cursor: loading ? 'not-allowed' : 'pointer' }}>{loading ? 'Saving...' : '✓ Complete Profile'}</button>
                </div>

                {!isEditingProfile && (
                  <button type="button" onClick={handleSkip} style={{ width: '100%', marginTop: '10px', padding: '8px', background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '12px', cursor: 'pointer', textDecoration: 'underline' }}>Skip for now — I'll complete this later</button>
                )}
              </>
            )}

          </div>
        </div>
      </div>

      <style>{`
        @keyframes profilePopIn {
          from { opacity:0; transform:scale(0.93) translateY(12px) }
          to   { opacity:1; transform:scale(1) translateY(0) }
        }
      `}</style>
    </>
  );
}
