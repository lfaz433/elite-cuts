import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Building2, LogOut, ShieldCheck, UserPlus } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { db, functions } from '../../lib/firebase';
import {
  DEFAULT_SALON_ADMIN_PERMISSIONS,
  DEFAULT_WORKER_PERMISSIONS,
  PERMISSION_KEYS,
} from '../../lib/marketplace/permissions';
import type { PermissionKey, SalonLocation } from '../../lib/marketplace/types';
import {
  isManagerEligibleMembership,
  isVerifiedMarketplacePrincipal,
  managerLocationForRoute,
  managerLocationIds,
} from '../../lib/marketplace/access';
import LocationForm from '../brand/LocationForm';
import SalonDesk from '../brand/SalonDesk';
import type { HoursCache } from '../brand/SalonHours';
import '../brand/salonDesk.css';
import MembershipPermissionManager, { type PermissionMember } from '../brand/MembershipPermissionManager';
import PermissionEditor from '../brand/PermissionEditor';
import SalonHiringManager from '../brand/SalonHiringManager';
import WorkerInviteDialog from '../brand/WorkerInviteDialog';
import ReferralCard from '../referrals/ReferralCard';
import { useAuth } from '../context/AuthContext';
import { useWorkspace } from '../context/WorkspaceContext';

const updateMembershipPermissions = httpsCallable<
  { membershipId: string; permissions: Record<PermissionKey, boolean> },
  { membershipId: string; permissions: Record<PermissionKey, boolean> }
>(functions, 'updateMembershipPermissions');

function locationRecord(id: string, data: Record<string, unknown>): SalonLocation | null {
  if (
    typeof data.brandId !== 'string' ||
    typeof data.name !== 'string' ||
    typeof data.city !== 'string' ||
    typeof data.countryCode !== 'string'
  )
    return null;
  return {
    id,
    brandId: data.brandId,
    name: data.name,
    city: data.city,
    countryCode: data.countryCode,
    ...(typeof data.address === 'string' ? { address: data.address } : {}),
    ...(typeof data.phone === 'string' ? { phone: data.phone } : {}),
    ...(typeof data.timezone === 'string' ? { timezone: data.timezone } : {}),
  };
}

function permissionMemberRecord(id: string, data: Record<string, unknown>): PermissionMember | null {
  if (
    data.role !== 'salon_admin' ||
    data.status !== 'active' ||
    typeof data.permissions !== 'object' ||
    data.permissions === null
  )
    return null;
  const permissionValues = data.permissions as Record<string, unknown>;
  const permissions = { ...DEFAULT_SALON_ADMIN_PERMISSIONS } as Record<PermissionKey, boolean>;
  for (const key of PERMISSION_KEYS) {
    if (typeof permissionValues[key] !== 'boolean') return null;
    permissions[key] = permissionValues[key] as boolean;
  }
  return {
    id,
    displayName:
      typeof data.displayName === 'string' && data.displayName.trim()
        ? data.displayName.trim()
        : 'Salon Admin',
    email: typeof data.email === 'string' ? data.email : 'Compte membre',
    permissions,
  };
}

export default function BrandDashboard() {
  const { user, logout, refreshSession } = useAuth();
  const { brandId, locationId, selectLocation } = useWorkspace();
  const hoursCache = useMemo<HoursCache>(() => new Map(), [brandId, user?.id]);
  const navigate = useNavigate();
  const route = useLocation();
  const [locations, setLocations] = useState<SalonLocation[]>([]);
  const [brandName, setBrandName] = useState('Espace multi-salon');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showLocationForm, setShowLocationForm] = useState(false);
  const [showWorkerInvite, setShowWorkerInvite] = useState(false);
  const [permissionMembers, setPermissionMembers] = useState<PermissionMember[]>([]);
  const [selectedPermissionMemberId, setSelectedPermissionMemberId] = useState('');
  const [permissionDraft, setPermissionDraft] = useState<Record<PermissionKey, boolean>>({
    ...DEFAULT_SALON_ADMIN_PERMISSIONS,
  });
  const [savingPermissions, setSavingPermissions] = useState(false);

  const isPrincipal = isVerifiedMarketplacePrincipal(user);
  const assignedLocationIds = useMemo(
    () => (user && brandId ? managerLocationIds(user.memberships, brandId) : []),
    [brandId, user?.memberships],
  );

  const loadLocations = useCallback(async () => {
    if (!brandId) {
      setLocations([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      if (isPrincipal) {
        const [brandSnapshot, locationSnapshot] = await Promise.all([
          getDoc(doc(db, 'brands', brandId)),
          getDocs(query(collection(db, 'salonLocations'), where('brandId', '==', brandId))),
        ]);
        const brand = brandSnapshot.data();
        if (brandSnapshot.exists() && typeof brand?.name === 'string') setBrandName(brand.name);
        setLocations(
          locationSnapshot.docs
            .map((item) => locationRecord(item.id, item.data()))
            .filter((item): item is SalonLocation => item !== null)
            .sort((left, right) => left.city.localeCompare(right.city)),
        );
      } else {
        const snapshots = await Promise.all(
          assignedLocationIds.map((id) => getDoc(doc(db, 'salonLocations', id))),
        );
        setLocations(
          snapshots
            .filter((item) => item.exists())
            .map((item) => locationRecord(item.id, item.data()))
            .filter((item): item is SalonLocation => item !== null && item.brandId === brandId)
            .sort((left, right) => left.city.localeCompare(right.city)),
        );
      }
    } catch (reason) {
      console.error('Failed to load salon locations:', reason);
      setError('Impossible de charger les salons autorisés.');
    } finally {
      setLoading(false);
    }
  }, [assignedLocationIds, brandId, isPrincipal]);

  useEffect(() => {
    void loadLocations();
  }, [loadLocations]);

  useEffect(() => {
    if (locations.length === 0) return;
    const routeLocationId = route.pathname.match(/^\/brand\/locations\/([^/]+)/)?.[1];
    const accessibleLocationId = managerLocationForRoute(
      routeLocationId,
      locations.map((location) => location.id),
      locationId,
    );
    if (!accessibleLocationId) return;
    selectLocation(accessibleLocationId);
    if (routeLocationId !== accessibleLocationId) {
      navigate(`/brand/locations/${accessibleLocationId}`, { replace: true });
    }
  }, [locationId, locations, navigate, route.pathname, selectLocation]);

  const teamOpen =
    route.pathname.endsWith('/permissions') ||
    new URLSearchParams(route.search).get('page') === 'Équipe et accès';
  useEffect(() => {
    if (!teamOpen || !isPrincipal || !brandId || !locationId) {
      setPermissionMembers([]);
      setSelectedPermissionMemberId('');
      return;
    }
    let cancelled = false;
    void getDocs(
      query(
        collection(db, 'memberships'),
        where('brandId', '==', brandId),
        where('locationId', '==', locationId),
      ),
    )
      .then((snapshot) => {
        if (cancelled) return;
        const members = snapshot.docs
          .map((item) => permissionMemberRecord(item.id, item.data()))
          .filter((item): item is PermissionMember => item !== null)
          .sort((left, right) => left.displayName.localeCompare(right.displayName));
        setPermissionMembers(members);
        setSelectedPermissionMemberId((current) => {
          const selected = members.find((member) => member.id === current) ?? members[0];
          setPermissionDraft(selected?.permissions ?? { ...DEFAULT_SALON_ADMIN_PERMISSIONS });
          return selected?.id ?? '';
        });
      })
      .catch((reason) => {
        if (cancelled) return;
        console.error('Failed to load Salon Admin memberships:', reason);
        setPermissionMembers([]);
        setSelectedPermissionMemberId('');
        toast.error('Impossible de charger les membres de ce salon.');
      });
    return () => {
      cancelled = true;
    };
  }, [brandId, isPrincipal, locationId, teamOpen]);

  const selectedLocation = locations.find((location) => location.id === locationId) ?? null;
  const selectedMembership = user?.memberships.find(
    (membership) =>
      membership.brandId === brandId &&
      membership.locationId === selectedLocation?.id &&
      isManagerEligibleMembership(membership),
  );
  const permissionValue = {
    ...DEFAULT_WORKER_PERMISSIONS,
    ...(selectedMembership?.permissions ?? {}),
  } as Record<PermissionKey, boolean>;
  const canManageServices = isPrincipal || permissionValue.manageServices;

  const selectPermissionMember = (membershipId: string) => {
    const member = permissionMembers.find((item) => item.id === membershipId);
    setSelectedPermissionMemberId(membershipId);
    if (member) setPermissionDraft({ ...member.permissions });
  };

  const savePermissionMember = async (membershipId: string) => {
    if (!isPrincipal || !membershipId) return;
    setSavingPermissions(true);
    try {
      const result = await updateMembershipPermissions({
        membershipId,
        permissions: permissionDraft,
      });
      setPermissionMembers((current) =>
        current.map((member) =>
          member.id === membershipId ? { ...member, permissions: { ...result.data.permissions } } : member,
        ),
      );
      toast.success('Droits du Salon Admin enregistrés.');
    } catch (reason) {
      console.error('Membership permission update failed:', reason);
      toast.error('Impossible d’enregistrer ces droits.');
    } finally {
      setSavingPermissions(false);
    }
  };

  const openLocation = (id: string) => {
    selectLocation(id);
    navigate(`/brand/locations/${id}`);
  };

  const handleCreated = async (id: string) => {
    await refreshSession();
    await loadLocations();
    setShowLocationForm(false);
    selectLocation(id);
    navigate(`/brand/locations/${id}`);
  };

  const canInvite = isPrincipal || permissionValue.inviteWorkers;
  return (
    <div className="salon-shell">
      <header className="salon-top">
        <div>
          <Building2 size={22} />
          <div>
            <small>BARBERBOARD</small>
            <strong>{brandName}</strong>
          </div>
        </div>
        <button aria-label="Se déconnecter" onClick={() => void logout()}>
          <LogOut size={18} />
        </button>
      </header>
      <main className="salon-main">
        {loading && <p role="status">Chargement des salons…</p>}
        {error && (
          <div role="alert">
            {error} <button onClick={() => void loadLocations()}>Réessayer</button>
          </div>
        )}
        {!!locations.length && (
          <label className="salon-selector">
            Salon actif
            <select
              value={selectedLocation?.id ?? ''}
              onChange={(e) => {
                setShowLocationForm(false);
                setShowWorkerInvite(false);
                openLocation(e.target.value);
              }}
            >
              {locations.map((l) => (
                <option value={l.id} key={l.id}>
                  {l.name} · {l.city}
                </option>
              ))}
            </select>
          </label>
        )}
        {showLocationForm && brandId && isPrincipal ? (
          <LocationForm
            brandId={brandId}
            onCreated={handleCreated}
            onCancel={() => setShowLocationForm(false)}
          />
        ) : selectedLocation ? (
          <SalonDesk
            hoursCache={hoursCache}
            key={selectedLocation.id + String(isPrincipal || permissionValue.manageBookings)}
            location={selectedLocation}
            bookings={isPrincipal || permissionValue.manageBookings}
            services={canManageServices}
            invite={canInvite}
            addSalon={isPrincipal ? () => setShowLocationForm(true) : undefined}
            team={
              <>
                {canInvite && (
                  <button className="salon-primary" onClick={() => setShowWorkerInvite(true)}>
                    <UserPlus size={16} /> Inviter un membre
                  </button>
                )}
                <section className="rounded-3xl border border-white/10 bg-[#111] p-6 sm:p-8">
                  <div className="mb-6 flex items-start gap-3">
                    <ShieldCheck className="mt-0.5 h-5 w-5 text-[#D4AF37]" />
                    <div>
                      <h3 className="font-black">
                        {isPrincipal ? 'Droits des Salon Admins' : 'Droits de votre accès'}
                      </h3>
                      <p className="mt-1 text-sm text-white/45">
                        {isPrincipal
                          ? 'Sélectionnez un membre de ce salon. Chaque changement est enregistré dans le journal d’audit.'
                          : 'Ces autorisations sont attribuées côté serveur et affichées en lecture seule.'}
                      </p>
                    </div>
                  </div>
                  {isPrincipal ? (
                    permissionMembers.length > 0 ? (
                      <MembershipPermissionManager
                        members={permissionMembers}
                        selectedId={selectedPermissionMemberId}
                        value={permissionDraft}
                        onSelect={selectPermissionMember}
                        onChange={setPermissionDraft}
                        onSave={savePermissionMember}
                        saving={savingPermissions}
                      />
                    ) : (
                      <p className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-5 text-sm text-white/50">
                        Aucun Salon Admin actif pour cet emplacement.
                      </p>
                    )
                  ) : (
                    <PermissionEditor
                      value={permissionValue}
                      onChange={() => undefined}
                      disabledKeys={PERMISSION_KEYS}
                      showRole={false}
                    />
                  )}
                </section>
              </>
            }
            hiring={
              (isPrincipal || permissionValue.manageJobs) && (
                <SalonHiringManager locationId={selectedLocation.id} canInviteWorkers={canInvite} />
              )
            }
            referral={
              <ReferralCard
                surface="brand"
                brandId={brandId}
                title="Faites connaître vos salons"
                description="Partagez votre lien et consultez vos crédits de parrainage."
              />
            }
          />
        ) : !loading && !error && !locations.length ? (
          <section className="salon-panel">
            <h1>Aucun salon accessible</h1>
            {isPrincipal ? (
              <button onClick={() => setShowLocationForm(true)}>Ajouter votre premier salon</button>
            ) : (
              <p>Demandez un accès au responsable du salon.</p>
            )}
          </section>
        ) : null}
      </main>
      {selectedLocation && canInvite && showWorkerInvite && (
        <WorkerInviteDialog
          locationId={selectedLocation.id}
          canInviteSalonAdmins={isPrincipal}
          open
          onOpenChange={setShowWorkerInvite}
        />
      )}
    </div>
  );
}
