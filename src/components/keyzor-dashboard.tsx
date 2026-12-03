"use client";

import React, { useState, useMemo, useEffect, useRef } from "react";
import Link from "next/link";
import { AgentsButton } from "@/components/agents/agents-button";
import { useRouter } from "next/navigation";
import { signOutAction } from "@/app/actions/auth-actions";
import type {
  EnrichedProject,
  EnrichedFeature,
  EnrichedStage,
} from "@/lib/services/lifecycle-service";
import {
  FourQuestionsCardRow,
  FeatureFlowchartView,
  FeatureGanttView,
  LinkBadge,
  ScheduleHealthBadge,
  formatDisplayDate,
  formatShortDate,
  getStageProgressDotClass,
} from "./flowchart-gantt-views";
import { KEYZOR_SKILL_VERSION } from "@/lib/api/skill-version";
import {
  BarChart3,
  GitCommitHorizontal,
  Plus,
  Share2,
  Copy,
  Check,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
  Layers,
  Activity,
  X,
  LogOut,
  KeyRound,
  Sparkles,
  Users,
  Trash2,
  Edit2,
  AlertCircle,
  CheckCircle2,
  UserPlus,
  UserCheck,
  UserX,
  Lock,
  Clock,
  Ban,
  Home,
  ArrowLeft,
  FolderGit2,
  Search,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  ArrowUp,
  ArrowDown,
} from "lucide-react";

function dedupLinks<T extends { url: string }>(links: T[]): T[] {
  const seen = new Set<string>();
  return links.filter((l) => {
    const key = (l.url || "").trim().toLowerCase().replace(/\/+$/, "");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type TableSortOption =
  | "incomplete_first"
  | "stage"
  | "updated_at"
  | "created_at"
  | "title"
  | "owner"
  | "timeline";

const COOKIE_SORT_KEY = "keyzor_table_sort";

function writeSortCookie(option: TableSortOption, order: "asc" | "desc") {
  if (typeof document === "undefined") return;
  try {
    const val = encodeURIComponent(`${option}:${order}`);
    const oneYearSeconds = 365 * 24 * 60 * 60;
    document.cookie = `${COOKIE_SORT_KEY}=${val}; path=/; max-age=${oneYearSeconds}; SameSite=Lax`;
  } catch (err) {
    console.warn("Failed to write sort cookie:", err);
  }
}

interface KeyzorDashboardProps {
  initialProjects: EnrichedProject[];
  initialSelectedProjectId?: string;
  defaultApiKey: string;
  userEmail: string;
  userName: string;
  userUsername?: string;
  currentUserId?: string;
  mode?: "home" | "project" | "feature";
  focusedFeatureId?: string;
  creatorSlug?: string;
  projectSlug?: string;
  initialSortBy?: TableSortOption;
  initialSortOrder?: "asc" | "desc";
}

export function KeyzorDashboard({
  initialProjects,
  initialSelectedProjectId,
  defaultApiKey,
  userEmail,
  userName,
  userUsername,
  currentUserId,
  mode = "home",
  focusedFeatureId,
  creatorSlug,
  projectSlug,
  initialSortBy,
  initialSortOrder,
}: KeyzorDashboardProps) {
  const router = useRouter();
  const [projects, setProjects] = useState<EnrichedProject[]>(initialProjects);
  const [currentUsername, setCurrentUsername] = useState<string>(
    userUsername || creatorSlug || ""
  );
  const [showUserModal, setShowUserModal] = useState(false);
  const [newUsernameInput, setNewUsernameInput] = useState("");
  const [isUpdatingUsername, setIsUpdatingUsername] = useState(false);
  const [userUpdateError, setUserUpdateError] = useState<string | null>(null);
  const [userUpdateSuccess, setUserUpdateSuccess] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    initialSelectedProjectId && initialProjects.some((p) => p.id === initialSelectedProjectId)
      ? initialSelectedProjectId
      : initialProjects[0]?.id || ""
  );
  const [viewMode, setViewMode] = useState<"gantt" | "flowchart" | "both">(
    "both"
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Modals state
  const [showAgentModal, setShowAgentModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showNewFeatureModal, setShowNewFeatureModal] = useState(false);
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [createProjectError, setCreateProjectError] = useState<string | null>(null);

  // Sharing & Collaboration Modals & State
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinModalTab, setJoinModalTab] = useState<"code" | "request">("code");
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [requestSlugInput, setRequestSlugInput] = useState("");
  const [joinMessage, setJoinMessage] = useState<string | null>(null);
  const [joinErrorMessage, setJoinErrorMessage] = useState<string | null>(null);

  const [shareModalTab, setShareModalTab] = useState<
    "collaborate" | "members" | "requests" | "stakeholder"
  >("collaborate");

  // Project Rename & Delete
  const [isEditingProjectName, setIsEditingProjectName] = useState(false);
  const [editProjectNameInput, setEditProjectNameInput] = useState("");
  const [showDeleteProjectConfirm, setShowDeleteProjectConfirm] = useState(false);

  // Active stage/feature quick editor
  const [editingFeature, setEditingFeature] = useState<EnrichedFeature | null>(
    null
  );
  const [editingStageId, setEditingStageId] = useState<string>("");
  const [editOwner, setEditOwner] = useState<string>("");
  const [editTargetDate, setEditTargetDate] = useState<string>("");
  const [editExpectedDate, setEditExpectedDate] = useState<string>("");
  const [editNotes, setEditNotes] = useState<string>("");
  const [editStartDate, setEditStartDate] = useState<string>("");
  const [editEndDate, setEditEndDate] = useState<string>("");
  const [newLinkLabel, setNewLinkLabel] = useState<string>("");
  const [newLinkUrl, setNewLinkUrl] = useState<string>("");
  const [newLinkType, setNewLinkType] = useState<string>("design_doc");
  const [newLinkMode, setNewLinkMode] = useState<"url" | "markdown">("url");
  const [newDocFilename, setNewDocFilename] = useState<string>("design.md");
  const [newDocContent, setNewDocContent] = useState<string>("");

  // New Feature form state
  const [newFeatTitle, setNewFeatTitle] = useState("");
  const [newFeatSummary, setNewFeatSummary] = useState("");
  const [newFeatOwner, setNewFeatOwner] = useState("Lead Architect + Coding Agent");
  const [newFeatTargetDate, setNewFeatTargetDate] = useState("2026-11-20");
  const [newFeatExpectedDate, setNewFeatExpectedDate] = useState("2026-11-18");
  const [newFeatCustomStages, setNewFeatCustomStages] = useState("");

  // New Project form state
  const [newProjName, setNewProjName] = useState("");
  const [newProjDesc, setNewProjDesc] = useState("");

  // API key generation inside Agent Modal
  const [activeApiKey, setActiveApiKey] = useState(defaultApiKey);
  const [activeApiKeyExpiresAt, setActiveApiKeyExpiresAt] = useState<string | null>(null);
  const [newKeyLabel, setNewKeyLabel] = useState("");

  const currentProject =
    projects.find((p) => p.id === selectedProjectId) || projects[0];

  // Stable identity so the Agents button only re-fetches when the project changes.
  const agentsButtonProject = useMemo(
    () => (currentProject ? { id: currentProject.id, name: currentProject.name } : null),
    [currentProject?.id, currentProject?.name] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const effectiveCreatorSlug =
    currentUsername ||
    creatorSlug ||
    currentProject?.creatorSlug ||
    (currentProject?.ownerEmail ? currentProject.ownerEmail.split("@")[0] : "creator");

  const handleUpdateUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = newUsernameInput.trim().toLowerCase();
    if (!target) return;
    setIsUpdatingUsername(true);
    setUserUpdateError(null);
    setUserUpdateSuccess(null);
    try {
      const res = await fetch("/api/v1/user", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: target }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUserUpdateError(data.error || "Failed to update username.");
      } else {
        const updated = data.data?.username || target;
        setCurrentUsername(updated);
        setUserUpdateSuccess("Username updated successfully!");
        setTimeout(() => setShowUserModal(false), 1200);
        if (mode === "project" && currentProject) {
          router.push(`/${updated}/${currentProject.slug}`);
        } else if (mode === "feature" && currentProject && focusedFeature) {
          router.push(`/${updated}/${currentProject.slug}/${focusedFeature.slug}`);
        } else {
          await refreshProjects(selectedProjectId);
        }
      }
    } catch (err: any) {
      setUserUpdateError(err?.message || "Failed to update username.");
    } finally {
      setIsUpdatingUsername(false);
    }
  };

  const focusedFeature =
    focusedFeatureId && currentProject
      ? currentProject.features.find(
          (f) =>
            f.id === focusedFeatureId ||
            f.slug.toLowerCase() === focusedFeatureId.toLowerCase()
        ) || null
      : null;

  // Keys whose agents are still running an older skill (they update themselves on next use).
  const [outdatedSkillKeyCount, setOutdatedSkillKeyCount] = useState(0);
  useEffect(() => {
    if (!showAgentModal) return;
    let cancelled = false;
    fetch("/api/v1/keys")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json?.keys) return;
        const outdated = (json.keys as Array<{ lastUsedAt: string | null; lastSkillVersion: number | null }>).filter(
          (k) => k.lastUsedAt && (k.lastSkillVersion ?? 0) < KEYZOR_SKILL_VERSION
        ).length;
        setOutdatedSkillKeyCount(outdated);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showAgentModal]);

  const topScrollRef = useRef<HTMLDivElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [tableOverflowWidth, setTableOverflowWidth] = useState<number>(0);

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) {
      setTableOverflowWidth(0);
      return;
    }
    const updateWidth = () => {
      setTableOverflowWidth(el.scrollWidth > el.clientWidth + 1 ? el.scrollWidth : 0);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    window.addEventListener("resize", updateWidth);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", updateWidth);
    };
  });

  const displayFeatures =
    mode === "feature" && focusedFeature
      ? [focusedFeature]
      : currentProject
      ? currentProject.features
      : [];

  const copyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const refreshProjects = async (keepProjectId?: string) => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/v1/projects");
      if (res.ok) {
        const listJson = await res.json();
        const slugs: string[] = (listJson.data?.projects || []).map(
          (p: { slug: string }) => p.slug
        );
        const fullList: EnrichedProject[] = [];
        for (const s of slugs) {
          const pr = await fetch(`/api/v1/projects/${s}`);
          if (pr.ok) {
            const pj = await pr.json();
            if (pj.data?.project) fullList.push(pj.data.project);
          }
        }
        setProjects(fullList);
        if (keepProjectId && fullList.some((p) => p.id === keepProjectId)) {
          setSelectedProjectId(keepProjectId);
        } else if (
          fullList.length > 0 &&
          !fullList.some((p) => p.id === selectedProjectId)
        ) {
          setSelectedProjectId(fullList[0].id);
        } else if (fullList.length === 0) {
          setSelectedProjectId("");
        }
      }
    } finally {
      setIsLoading(false);
    }
  };

  const openEditor = (feature: EnrichedFeature, stage?: EnrichedStage) => {
    const activeStage =
      stage ||
      feature.stages.find((s) => s.id === feature.currentStageId) ||
      feature.stages[0];
    setEditingFeature(feature);
    setEditingStageId(activeStage?.id || "");
    setEditOwner(feature.currentOwner);
    setEditTargetDate(feature.targetDate || "");
    setEditExpectedDate(feature.expectedDate || "");
    setEditNotes(activeStage?.notes || "");
    setEditStartDate(
      activeStage?.actualStartDate || activeStage?.plannedStartDate || ""
    );
    setEditEndDate(
      activeStage?.actualEndDate || activeStage?.plannedEndDate || ""
    );
    setNewLinkLabel("");
    setNewLinkUrl("");
  };

  const handleQuickAdvance = async (feature: EnrichedFeature) => {
    setIsLoading(true);
    try {
      await fetch(`/api/v1/features/${feature.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "advance",
          actorName: userName,
          actorType: "human",
        }),
      });
      await refreshProjects(currentProject?.id);
      router.refresh();
    } finally {
      setIsLoading(false);
    }
  };

  const handleQuickReturn = async (feature: EnrichedFeature) => {
    setIsLoading(true);
    try {
      await fetch(`/api/v1/features/${feature.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "return",
          actorName: userName,
          actorType: "human",
        }),
      });
      await refreshProjects(currentProject?.id);
      router.refresh();
    } finally {
      setIsLoading(false);
    }
  };

  // Table search, filter, and sort state (Item 1.1 + sort options & cookie persistence)
  const [tableSearch, setTableSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [ownerFilter, setOwnerFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<TableSortOption>(
    initialSortBy || "incomplete_first"
  );
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(
    initialSortOrder || "desc"
  );

  // Sync sort preference from cookie on client mount if available
  useEffect(() => {
    if (typeof document === "undefined") return;
    const match = document.cookie
      .split("; ")
      .find((row) => row.startsWith(`${COOKIE_SORT_KEY}=`));
    if (match) {
      const raw = decodeURIComponent(match.split("=")[1] || "");
      const [b, o] = raw.split(":");
      if (
        [
          "incomplete_first",
          "stage",
          "updated_at",
          "created_at",
          "title",
          "owner",
          "timeline",
        ].includes(b)
      ) {
        setSortBy(b as TableSortOption);
      }
      if (o === "asc" || o === "desc") {
        setSortOrder(o);
      }
    }
  }, []);

  const handleSortChange = (newSortBy: TableSortOption, newOrder?: "asc" | "desc") => {
    let nextOrder: "asc" | "desc";
    if (newOrder) {
      nextOrder = newOrder;
    } else if (newSortBy === sortBy) {
      nextOrder = sortOrder === "asc" ? "desc" : "asc";
    } else {
      nextOrder =
        newSortBy === "incomplete_first" ||
        newSortBy === "created_at" ||
        newSortBy === "updated_at"
          ? "desc"
          : "asc";
    }
    setSortBy(newSortBy);
    setSortOrder(nextOrder);
    writeSortCookie(newSortBy, nextOrder);
  };

  const uniqueOwners = useMemo(() => {
    const set = new Set<string>();
    displayFeatures.forEach((f) => {
      const o = f.fourQuestions?.who || f.currentOwner;
      if (o && o.trim()) set.add(o.trim());
    });
    return Array.from(set).sort();
  }, [displayFeatures]);

  const filteredFeatures = useMemo(() => {
    return displayFeatures
      .filter((feat) => {
        if (tableSearch.trim()) {
          const q = tableSearch.toLowerCase();
          const matchTitle = feat.title.toLowerCase().includes(q);
          const matchSummary = (feat.summary || "").toLowerCase().includes(q);
          const matchOwner = (feat.currentOwner || feat.fourQuestions?.who || "").toLowerCase().includes(q);
          const matchStage = (feat.fourQuestions?.where?.stageName || "").toLowerCase().includes(q);
          if (!matchTitle && !matchSummary && !matchOwner && !matchStage) {
            return false;
          }
        }
        if (stageFilter !== "all") {
          const stageIdx = feat.fourQuestions?.where?.stageIndex;
          if (stageIdx !== undefined && String(stageIdx + 1) !== stageFilter) {
            return false;
          }
        }
        if (ownerFilter !== "all") {
          const owner = feat.fourQuestions?.who || feat.currentOwner || "";
          if (!owner.toLowerCase().includes(ownerFilter.toLowerCase())) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        let cmp = 0;

        if (sortBy === "incomplete_first") {
          // Feature is done if status === "completed" OR percentComplete === 100
          const aDone =
            a.status === "completed" ||
            a.fourQuestions?.where?.percentComplete === 100 ||
            (a.stages && a.stages.length > 0 && a.stages.every((s) => s.status === "completed"));
          const bDone =
            b.status === "completed" ||
            b.fourQuestions?.where?.percentComplete === 100 ||
            (b.stages && b.stages.length > 0 && b.stages.every((s) => s.status === "completed"));

          const aIncompleteStages = aDone
            ? 0
            : (a.stages || []).filter((s) => s.status !== "completed").length;
          const bIncompleteStages = bDone
            ? 0
            : (b.stages || []).filter((s) => s.status !== "completed").length;

          if (aDone !== bDone) {
            // Incomplete features first (at top), done (7/7) features at bottom
            cmp = aDone ? 1 : -1;
          } else if (!aDone && !bDone) {
            // Both incomplete: sort by incomplete stage count descending (most stages remaining first)
            if (aIncompleteStages !== bIncompleteStages) {
              cmp = bIncompleteStages - aIncompleteStages;
            } else {
              // Tie-break by stage index ascending (Stage 1 -> Stage 2 ...)
              const aStage = a.fourQuestions?.where?.stageIndex ?? 0;
              const bStage = b.fourQuestions?.where?.stageIndex ?? 0;
              cmp = aStage - bStage;
            }
          } else {
            // Both done: sort by updatedAt descending
            const aTime = new Date(a.updatedAt || 0).getTime();
            const bTime = new Date(b.updatedAt || 0).getTime();
            cmp = bTime - aTime;
          }

          return sortOrder === "asc" ? -cmp : cmp;
        }

        if (sortBy === "created_at") {
          const aTime = new Date(a.createdAt || a.updatedAt || 0).getTime();
          const bTime = new Date(b.createdAt || b.updatedAt || 0).getTime();
          cmp = aTime - bTime;
        } else if (sortBy === "updated_at") {
          const aTime = new Date(a.updatedAt || 0).getTime();
          const bTime = new Date(b.updatedAt || 0).getTime();
          cmp = aTime - bTime;
        } else if (sortBy === "stage") {
          const aIdx = a.fourQuestions?.where?.stageIndex ?? 0;
          const bIdx = b.fourQuestions?.where?.stageIndex ?? 0;
          cmp = aIdx - bIdx;
        } else if (sortBy === "title") {
          cmp = a.title.localeCompare(b.title);
        } else if (sortBy === "owner") {
          const aOwner = a.fourQuestions?.who || a.currentOwner || "";
          const bOwner = b.fourQuestions?.who || b.currentOwner || "";
          cmp = aOwner.localeCompare(bOwner);
        } else if (sortBy === "timeline") {
          const aDate = a.fourQuestions?.whenExpectDone || a.expectedDate || "";
          const bDate = b.fourQuestions?.whenExpectDone || b.expectedDate || "";
          cmp = aDate.localeCompare(bDate);
        }

        if (cmp === 0) {
          const aTime = new Date(a.updatedAt || 0).getTime();
          const bTime = new Date(b.updatedAt || 0).getTime();
          return bTime - aTime;
        }

        return sortOrder === "asc" ? cmp : -cmp;
      });
  }, [displayFeatures, tableSearch, stageFilter, ownerFilter, sortBy, sortOrder]);

  const handleSaveFeatureUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFeature) return;
    setIsLoading(true);
    try {
      const links =
        newLinkMode === "markdown"
          ? newDocContent.trim()
            ? [
                {
                  label: newLinkLabel.trim() || newDocFilename.trim() || "design.md",
                  filename: newDocFilename.trim() || "design.md",
                  content: newDocContent,
                  linkType: newLinkType,
                  stageId: editingStageId || undefined,
                },
              ]
            : undefined
          : newLinkLabel.trim() && newLinkUrl.trim()
          ? [
              {
                label: newLinkLabel.trim(),
                url: newLinkUrl.trim(),
                linkType: newLinkType,
                stageId: editingStageId || undefined,
              },
            ]
          : undefined;

      await fetch(`/api/v1/features/${editingFeature.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_stage",
          stageId: editingStageId,
          currentOwner: editOwner,
          targetDate: editTargetDate || null,
          expectedDate: editExpectedDate || null,
          notes: editNotes,
          actualStartDate: editStartDate || null,
          actualEndDate: editEndDate || null,
          links,
          actorName: userName,
          actorType: "human",
        }),
      });
      setEditingFeature(null);
      setNewDocContent("");
      await refreshProjects(currentProject?.id);
      router.refresh();
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateFeature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentProject || !newFeatTitle.trim()) return;
    setIsLoading(true);
    try {
      const customStages = newFeatCustomStages
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name) => ({ name }));

      await fetch(`/api/v1/projects/${currentProject.slug}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newFeatTitle.trim(),
          summary: newFeatSummary.trim(),
          currentOwner: newFeatOwner.trim() || "Lead Architect",
          targetDate: newFeatTargetDate || undefined,
          expectedDate: newFeatExpectedDate || undefined,
          customStages: customStages.length > 0 ? customStages : undefined,
          actorName: userName,
          actorType: "human",
        }),
      });
      setNewFeatTitle("");
      setNewFeatSummary("");
      setNewFeatCustomStages("");
      setShowNewFeatureModal(false);
      await refreshProjects(currentProject.id);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjName.trim()) return;
    setIsLoading(true);
    setCreateProjectError(null);
    try {
      const res = await fetch("/api/v1/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newProjName.trim(),
          description: newProjDesc.trim(),
          actorName: userName,
          actorType: "human",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setCreateProjectError(json.error || "Failed to create project.");
        return;
      }
      setNewProjName("");
      setNewProjDesc("");
      setShowNewProjectModal(false);
      const createdProj = json.data?.project;
      if (createdProj) {
        const creator = createdProj.creatorSlug || effectiveCreatorSlug;
        router.push(`/${creator}/${createdProj.slug}`);
      } else {
        await refreshProjects();
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleShareSettings = async (options: {
    shareEnabled?: boolean;
    rotateToken?: boolean;
  }) => {
    if (!currentProject) return;
    setIsLoading(true);
    try {
      await fetch(`/api/v1/projects/${currentProject.slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(options),
      });
      await refreshProjects(currentProject.id);
    } finally {
      setIsLoading(false);
    }
  };

  const handleGenerateKey = async () => {
    const res = await fetch("/api/v1/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newKeyLabel.trim() || "Coding Agent Skill Key",
      }),
    });
    if (res.ok) {
      const json = await res.json();
      if (json.key?.rawKey) {
        setActiveApiKey(json.key.rawKey);
        setActiveApiKeyExpiresAt(json.key.expiresAt ?? null);
        setNewKeyLabel("");
      }
    }
  };

  const isOwner = currentProject?.userRole === "owner";

  const handleJoinWithCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCodeInput.trim()) return;
    setIsLoading(true);
    setJoinErrorMessage(null);
    setJoinMessage(null);
    try {
      const res = await fetch("/api/v1/projects/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: joinCodeInput.trim() }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setJoinMessage(json.data.message || "Successfully joined project!");
        setJoinCodeInput("");
        await refreshProjects(json.data.project.id);
        setTimeout(() => {
          setShowJoinModal(false);
          setJoinMessage(null);
        }, 1500);
      } else {
        setJoinErrorMessage(json.error || "Failed to join project.");
      }
    } catch (err) {
      setJoinErrorMessage((err as Error).message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRequestAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requestSlugInput.trim()) return;
    setIsLoading(true);
    setJoinErrorMessage(null);
    setJoinMessage(null);
    try {
      const slug = requestSlugInput.trim().toLowerCase();
      const res = await fetch(`/api/v1/projects/${slug}/access-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setJoinMessage(json.data.message || "Request submitted successfully!");
        setRequestSlugInput("");
      } else {
        setJoinErrorMessage(json.error || "Failed to request access.");
      }
    } catch (err) {
      setJoinErrorMessage((err as Error).message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRotateInviteCode = async () => {
    if (!currentProject) return;
    setIsLoading(true);
    try {
      const res = await fetch(
        `/api/v1/projects/${currentProject.slug}/invites`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rotate: true }),
        }
      );
      if (res.ok) {
        await refreshProjects(currentProject.id);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeactivateInviteCode = async (inviteId?: string) => {
    if (!currentProject) return;
    setIsLoading(true);
    try {
      const res = await fetch(
        `/api/v1/projects/${currentProject.slug}/invites`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: inviteId }),
        }
      );
      if (res.ok) {
        await refreshProjects(currentProject.id);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleReviewRequest = async (
    requestId: string,
    status: "approved" | "rejected"
  ) => {
    if (!currentProject) return;
    setIsLoading(true);
    try {
      const res = await fetch(
        `/api/v1/projects/${currentProject.slug}/access-requests/${requestId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        }
      );
      if (res.ok) {
        await refreshProjects(currentProject.id);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleRemoveCollaborator = async (targetUserId: string) => {
    if (!currentProject) return;
    if (!confirm("Are you sure you want to remove this collaborator?")) return;
    setIsLoading(true);
    try {
      const res = await fetch(
        `/api/v1/projects/${currentProject.slug}/collaborators/${targetUserId}`,
        {
          method: "DELETE",
        }
      );
      if (res.ok) {
        await refreshProjects(currentProject.id);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleRenameProject = async () => {
    if (!currentProject || !editProjectNameInput.trim()) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/v1/projects/${currentProject.slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: editProjectNameInput.trim() }),
      });
      if (res.ok) {
        const json = await res.json();
        const renamed = json.data?.project;
        setIsEditingProjectName(false);
        if (renamed && mode === "project") {
          router.push(`/${renamed.creatorSlug || effectiveCreatorSlug}/${renamed.slug}`);
        } else {
          await refreshProjects(currentProject.id);
        }
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!currentProject) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/v1/projects/${currentProject.slug}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setShowDeleteProjectConfirm(false);
        router.push("/");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:3000";

  const shareUrl = currentProject
    ? `${origin}/share/${encodeURIComponent(currentProject.encryptedShareToken)}`
    : "";

  const inviteUrl = currentProject?.inviteCode
    ? `${origin}/join?code=${currentProject.inviteCode}`
    : `${origin}/join`;

  const agentOnboardingPrompt = `Save KEYZOR_API_KEY=${activeApiKey} in .env.local (ensure .env.local is gitignored and never write raw API keys into tracked files), then fetch ${origin}/hello?format=skill with the header "Authorization: Bearer $KEYZOR_API_KEY" (read the key from .env.local; never put it in a URL) and save the returned instructions as your KEYZOR skill (SKILL.md). Whenever we brainstorm a new feature, finish a design.md, demo a prototype, or open a PR, ask me: "Would you like to update the KEYZOR flowchart?"`;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/90 px-6 py-3.5 shadow-2xs">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          {/* Brand & Project Switcher */}
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 font-bold text-base shadow-2xs">
                K
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold tracking-tight text-slate-900 text-base">
                    KEYZOR
                  </span>
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold">
                    AI-Native Flowchart
                  </span>
                </div>
              </div>
            </div>

            <div className="h-5 w-px bg-slate-200 hidden sm:block" />

            {/* Mode-specific Switcher / Buttons */}
            {mode === "home" ? (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setJoinErrorMessage(null);
                    setJoinMessage(null);
                    setShowJoinModal(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 hover:text-slate-900 text-xs font-semibold transition shadow-2xs"
                  title="Join Project with Code or Request Access"
                >
                  <UserPlus className="w-3.5 h-3.5 text-indigo-600" />
                  <span className="hidden sm:inline">Join</span>
                </button>
                <button
                  onClick={() => {
                    setCreateProjectError(null);
                    setShowNewProjectModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition"
                  title="Create New Project"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>New Project</span>
                </button>
              </div>
            ) : mode === "feature" ? (
              <div className="flex items-center gap-2">
                <Link
                  href={`/${effectiveCreatorSlug}/${currentProject?.slug}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 hover:text-slate-900 text-xs font-semibold transition shadow-2xs"
                  title={`Back to project ${currentProject?.name || ""}`}
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Back to project</span>
                </Link>
                {currentProject && (
                  <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-mono text-slate-700 max-w-[200px] truncate">
                    <span className="text-slate-500 truncate">{currentProject.name}</span>
                    <span className="text-slate-400">/</span>
                    <span className="font-semibold text-indigo-700 truncate">
                      {focusedFeature?.title || "Feature"}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              /* mode === "project" */
              <div className="flex items-center gap-2">
                <Link
                  href="/"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 hover:text-slate-900 text-xs font-semibold transition shadow-2xs"
                  title="Return to Home"
                >
                  <Home className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Home</span>
                </Link>
                {currentProject && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-mono text-slate-700">
                    <span className="text-slate-400 font-normal">{effectiveCreatorSlug} /</span>
                    <span className="font-semibold text-slate-900">{currentProject.slug}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Action Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Agents button: per-project agent count, one-time pop-up, panel (spec §4.5) */}
            <AgentsButton
              project={agentsButtonProject}
              onOpenLegacyKeys={() => setShowAgentModal(true)}
            />

            {/* Share & Collaborate Button */}
            {currentProject && mode !== "home" && (
              <button
                onClick={() => {
                  setShareModalTab("collaborate");
                  setShowShareModal(true);
                }}
                className="relative inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 hover:text-slate-900 text-xs font-semibold transition shadow-2xs"
              >
                <Users className="w-3.5 h-3.5 text-slate-500" />
                <span>Share &amp; Collaborate</span>
                {currentProject?.pendingRequestsCount && currentProject.pendingRequestsCount > 0 ? (
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping absolute -top-0.5 -right-0.5" />
                ) : null}
              </button>
            )}

            {/* New Feature Flowchart Button */}
            {mode === "project" && currentProject && (
              <button
                onClick={() => setShowNewFeatureModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition shadow-sm"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>New Feature Flow</span>
              </button>
            )}

            {/* User Badge & Sign Out */}
            <div className="hidden lg:flex items-center gap-2 pl-2 border-l border-slate-200 text-xs text-slate-500">
              <button
                type="button"
                onClick={() => {
                  setNewUsernameInput(currentUsername || effectiveCreatorSlug);
                  setUserUpdateError(null);
                  setUserUpdateSuccess(null);
                  setShowUserModal(true);
                }}
                className="flex flex-col text-left hover:opacity-80 transition cursor-pointer group"
                title="Account Settings — click to edit username handle"
              >
                <span className="truncate max-w-[140px] font-semibold text-slate-800 group-hover:text-indigo-600 transition-colors">
                  {userName}
                </span>
                <span className="truncate max-w-[140px] font-mono text-[10px] text-indigo-600 font-medium">
                  @{currentUsername || effectiveCreatorSlug}
                </span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await signOutAction();
                }}
                className="p-1.5 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition"
                title="Sign Out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-6 space-y-6">
        {mode === "home" ? (
          projects.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-12 text-center bg-white border border-slate-200/90 rounded-2xl shadow-xs max-w-lg mx-auto my-16 space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600">
                <Plus className="w-6 h-6 stroke-[2.5]" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-slate-900">
                  Create a new project to begin
                </h2>
                <p className="text-xs text-slate-500 max-w-sm">
                  Get started by creating your first project to track feature flowcharts, timelines, and developer handoffs.
                </p>
              </div>
              <button
                onClick={() => {
                  setCreateProjectError(null);
                  setShowNewProjectModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>Create Project</span>
              </button>
            </div>
          ) : (
            <div className="max-w-5xl mx-auto space-y-6 my-2">
              <div className="bg-white border border-slate-200/90 rounded-2xl p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h1 className="text-xl font-bold text-slate-900">
                    Welcome to KEYZOR
                  </h1>
                  <p className="text-xs text-slate-500 max-w-md">
                    Select a project to inspect its feature lifecycle, Gantt timeline, and agent handoffs, or initialize a new project roadmap.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setJoinErrorMessage(null);
                      setJoinMessage(null);
                      setShowJoinModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold shadow-2xs transition"
                  >
                    <UserPlus className="w-4 h-4 text-indigo-600" />
                    <span>Join Project</span>
                  </button>
                  <button
                    onClick={() => {
                      setCreateProjectError(null);
                      setShowNewProjectModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>Create Project</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-mono uppercase tracking-wider text-slate-500 font-bold">
                    Your Projects ({projects.length})
                  </h2>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {projects.map((p) => {
                    const creator = p.creatorSlug || effectiveCreatorSlug;
                    const pUrl = `/${creator}/${p.slug}`;
                    const completedCount = p.features.filter((f) => f.status === "completed").length;
                    return (
                      <Link
                        key={p.id}
                        href={pUrl}
                        className="group bg-white border border-slate-200/90 hover:border-indigo-400 rounded-2xl p-5 shadow-xs hover:shadow-md transition flex flex-col justify-between"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold">
                              {creator} / {p.slug}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400 uppercase font-semibold">
                              {p.userRole || "owner"}
                            </span>
                          </div>
                          <h3 className="text-base font-bold text-slate-900 group-hover:text-indigo-600 transition-colors">
                            {p.name}
                          </h3>
                          {p.description ? (
                            <p className="text-xs text-slate-500 line-clamp-2">
                              {p.description}
                            </p>
                          ) : (
                            <p className="text-xs text-slate-400 italic">
                              No description provided
                            </p>
                          )}
                        </div>

                        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                          <div className="flex items-center gap-3">
                            <span className="font-semibold text-slate-800">
                              {p.features.length} feature{p.features.length === 1 ? "" : "s"}
                            </span>
                            {completedCount > 0 && (
                              <span className="text-emerald-600 font-medium">
                                {completedCount} shipped
                              </span>
                            )}
                          </div>
                          <span className="text-indigo-600 font-semibold group-hover:translate-x-0.5 transition-transform inline-flex items-center gap-1 text-xs">
                            View Flowchart →
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </div>
            </div>
          )
        ) : !currentProject ? (
          <div className="flex flex-col items-center justify-center p-12 text-center bg-white border border-slate-200/90 rounded-2xl shadow-xs max-w-lg mx-auto my-16 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600">
              <Plus className="w-6 h-6 stroke-[2.5]" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-slate-900">
                Project Not Found
              </h2>
              <p className="text-xs text-slate-500 max-w-sm">
                The requested project could not be found or you do not have permission to view it.
              </p>
            </div>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition"
            >
              <Home className="w-4 h-4" />
              <span>Back to Home</span>
            </Link>
          </div>
        ) : mode === "feature" && !focusedFeature ? (
          <div className="flex flex-col items-center justify-center p-12 text-center bg-white border border-slate-200/90 rounded-2xl shadow-xs max-w-lg mx-auto my-16 space-y-4">
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-slate-900">
                Feature Not Found
              </h2>
              <p className="text-xs text-slate-500 max-w-sm">
                The feature you requested does not exist in project '{currentProject.name}'.
              </p>
            </div>
            <Link
              href={`/${effectiveCreatorSlug}/${currentProject.slug}`}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Project</span>
            </Link>
          </div>
        ) : (
          <>
            {/* Project / Feature Header Banner */}
            {mode === "feature" && focusedFeature ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200/90 rounded-2xl p-4 shadow-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/${effectiveCreatorSlug}/${currentProject.slug}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{currentProject.name}</span>
                  </Link>
                  <span className="text-slate-400">/</span>
                    <h1 className="text-lg font-bold text-slate-900">
                      {focusedFeature.title}
                    </h1>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => openEditor(focusedFeature)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs hover:border-slate-400 hover:text-slate-900 transition"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Edit Feature</span>
                    </button>
                  <button
                    onClick={() => refreshProjects(currentProject.id)}
                    className="p-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 hover:text-indigo-600 transition shadow-2xs"
                    title="Refresh latest AI agent updates"
                  >
                    <RefreshCw
                      className={`w-4 h-4 ${isLoading ? "animate-spin text-indigo-600" : ""}`}
                    />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {isEditingProjectName ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={editProjectNameInput}
                          onChange={(e) => setEditProjectNameInput(e.target.value)}
                          className="text-lg font-bold text-slate-900 border border-indigo-400 rounded-lg px-2.5 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                          placeholder="Project name"
                          autoFocus
                        />
                        <button
                          onClick={handleRenameProject}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 shadow-2xs"
                        >
                          Save
                        </button>
                        <button
                          onClick={() => setIsEditingProjectName(false)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-xs font-semibold hover:bg-slate-200"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <h1 className="text-xl font-bold text-slate-900">
                          {currentProject.name}
                        </h1>
                        {isOwner && (
                          <button
                            onClick={() => {
                              setEditProjectNameInput(currentProject.name);
                              setIsEditingProjectName(true);
                            }}
                            className="p-1 rounded-md text-slate-400 hover:text-indigo-600 hover:bg-slate-100 transition"
                            title="Rename Project (Owner Only)"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    <span className="text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200 font-medium">
                      /{currentProject.slug}
                    </span>

                    {isOwner ? (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                        Owner
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
                        Collaborator
                      </span>
                    )}

                    {currentProject.pendingRequestsCount && currentProject.pendingRequestsCount > 0 ? (
                      <button
                        onClick={() => {
                          setShareModalTab("requests");
                          setShowShareModal(true);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 animate-pulse hover:bg-rose-100 transition"
                      >
                        <UserCheck className="w-3 h-3 text-rose-600" />
                        <span>
                          {currentProject.pendingRequestsCount} Request
                          {currentProject.pendingRequestsCount > 1 ? "s" : ""}
                        </span>
                      </button>
                    ) : null}

                    {isOwner && (
                      <button
                        onClick={() => setShowDeleteProjectConfirm(true)}
                        className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition ml-1"
                        title="Delete Project (Owner Only)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {currentProject.description && (
                    <p className="text-sm text-slate-500 mt-1">
                      {currentProject.description}
                    </p>
                  )}
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 self-start md:self-auto">
                  <button
                    onClick={() => refreshProjects(currentProject.id)}
                    className="p-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 hover:text-indigo-600 transition shadow-2xs"
                    title="Refresh latest AI agent updates"
                  >
                    <RefreshCw
                      className={`w-4 h-4 ${isLoading ? "animate-spin text-indigo-600" : ""}`}
                    />
                  </button>
                </div>
              </div>
            )}

            {/* Executive Overview Summary Table */}
            {currentProject && displayFeatures.length > 0 && (
              <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-xs">
                {/* Header */}
                <div className="px-5 py-3 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    <h2 className="text-xs font-mono uppercase tracking-wider text-slate-800 font-bold">
                      Executive Overview {mode === "feature" && focusedFeature ? `— ${focusedFeature.title}` : ""}
                    </h2>
                  </div>
                  {mode === "project" && (
                    <span className="text-xs text-slate-400 hidden sm:inline">
                      Click any feature to view dedicated flowchart
                    </span>
                  )}
                </div>

                {/* Table Search & Filter Toolbar (Item 1.1) */}
                <div className="px-5 py-3 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[280px]">
                    <div className="relative flex-1 max-w-sm">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={tableSearch}
                        onChange={(e) => setTableSearch(e.target.value)}
                        placeholder="Search features, notes, owners..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      />
                      {tableSearch && (
                        <button
                          type="button"
                          onClick={() => setTableSearch("")}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Stage Filter */}
                    <div className="relative">
                      <select
                        value={stageFilter}
                        onChange={(e) => setStageFilter(e.target.value)}
                        className="appearance-none pl-3 pr-8 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      >
                        <option value="all">All Stages</option>
                        {Array.from({ length: 7 }, (_, i) => (
                          <option key={i + 1} value={String(i + 1)}>
                            Stage {i + 1}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>

                    {/* Owner Filter */}
                    {uniqueOwners.length > 0 && (
                      <div className="relative">
                        <select
                          value={ownerFilter}
                          onChange={(e) => setOwnerFilter(e.target.value)}
                          className="appearance-none pl-3 pr-8 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 font-medium max-w-[180px] truncate focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                        >
                          <option value="all">All Owners</option>
                          {uniqueOwners.map((owner) => (
                            <option key={owner} value={owner}>
                              {owner}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      </div>
                    )}

                    {/* Sort Options */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-medium text-[11px] uppercase font-mono tracking-wider hidden lg:inline">
                        Sort:
                      </span>
                      <div className="relative">
                        <select
                          value={sortBy}
                          onChange={(e) => handleSortChange(e.target.value as TableSortOption)}
                          className="appearance-none pl-3 pr-8 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                        >
                          <option value="incomplete_first">Incomplete First (Default)</option>
                          <option value="created_at">Date Created</option>
                          <option value="updated_at">Last Updated</option>
                          <option value="stage">Current Stage</option>
                          <option value="title">Feature Name</option>
                          <option value="owner">Current Owner</option>
                          <option value="timeline">Timeline</option>
                        </select>
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSortChange(sortBy, sortOrder === "asc" ? "desc" : "asc")}
                        className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 transition shadow-2xs"
                        title={
                          sortOrder === "asc"
                            ? "Ascending order (click to switch to Descending)"
                            : "Descending order (click to switch to Ascending)"
                        }
                      >
                        {sortOrder === "asc" ? (
                          <ArrowUp className="w-3.5 h-3.5 text-indigo-600" />
                        ) : (
                          <ArrowDown className="w-3.5 h-3.5 text-indigo-600" />
                        )}
                      </button>
                    </div>

                    {(tableSearch || stageFilter !== "all" || ownerFilter !== "all") && (
                      <button
                        type="button"
                        onClick={() => {
                          setTableSearch("");
                          setStageFilter("all");
                          setOwnerFilter("all");
                        }}
                        className="text-xs text-indigo-600 hover:text-indigo-800 font-medium underline"
                      >
                        Reset Filters
                      </button>
                    )}
                  </div>

                  <div className="text-[11px] font-mono text-slate-500 shrink-0">
                    Showing {filteredFeatures.length} of {displayFeatures.length} features
                  </div>
                </div>

                {filteredFeatures.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 space-y-2">
                    <p>No features match your search or filter criteria.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setTableSearch("");
                        setStageFilter("all");
                        setOwnerFilter("all");
                      }}
                      className="text-xs text-indigo-600 hover:underline font-semibold"
                    >
                      Clear search and filters
                    </button>
                  </div>
                ) : (
                  <div>
                    {tableOverflowWidth > 0 && (
                      <div
                        ref={topScrollRef}
                        onScroll={() => {
                          if (tableScrollRef.current && topScrollRef.current) {
                            tableScrollRef.current.scrollLeft = topScrollRef.current.scrollLeft;
                          }
                        }}
                        className="overflow-x-auto border-b border-slate-200/80 bg-slate-50/70"
                      >
                        <div style={{ width: tableOverflowWidth, height: 10 }} />
                      </div>
                    )}
                    <div
                      ref={tableScrollRef}
                      onScroll={() => {
                        if (topScrollRef.current && tableScrollRef.current) {
                          topScrollRef.current.scrollLeft = tableScrollRef.current.scrollLeft;
                        }
                      }}
                      className="overflow-x-auto"
                    >
                      <table className="w-full text-left border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] font-mono uppercase text-slate-600 bg-slate-50 font-semibold select-none">
                            <th
                              className="py-2.5 px-3 cursor-pointer hover:text-indigo-600 transition"
                              onClick={() => handleSortChange("title")}
                            >
                              <div className="flex items-center gap-1">
                                <span>Feature</span>
                                {sortBy === "title" ? (
                                  sortOrder === "asc" ? <ChevronUp className="w-3 h-3 text-indigo-600" /> : <ChevronDown className="w-3 h-3 text-indigo-600" />
                                ) : (
                                  <ChevronsUpDown className="w-3 h-3 text-slate-300" />
                                )}
                              </div>
                            </th>
                            <th
                              className="py-2.5 px-3 cursor-pointer hover:text-indigo-600 transition"
                              onClick={() => handleSortChange("stage")}
                            >
                              <div className="flex items-center gap-1">
                                <span>Stage</span>
                                {sortBy === "stage" ? (
                                  sortOrder === "asc" ? <ChevronUp className="w-3 h-3 text-indigo-600" /> : <ChevronDown className="w-3 h-3 text-indigo-600" />
                                ) : (
                                  <ChevronsUpDown className="w-3 h-3 text-slate-300" />
                                )}
                              </div>
                            </th>
                            <th
                              className="py-2.5 px-3 min-w-[110px] cursor-pointer hover:text-indigo-600 transition"
                              onClick={() => handleSortChange("owner")}
                            >
                              <div className="flex items-center gap-1">
                                <span>Owner</span>
                                {sortBy === "owner" ? (
                                  sortOrder === "asc" ? <ChevronUp className="w-3 h-3 text-indigo-600" /> : <ChevronDown className="w-3 h-3 text-indigo-600" />
                                ) : (
                                  <ChevronsUpDown className="w-3 h-3 text-slate-300" />
                                )}
                              </div>
                            </th>
                            <th
                              className="py-2.5 px-3 cursor-pointer hover:text-indigo-600 transition"
                              onClick={() => handleSortChange("timeline")}
                            >
                              <div className="flex items-center gap-1">
                                <span>Timeline</span>
                                {sortBy === "timeline" ? (
                                  sortOrder === "asc" ? <ChevronUp className="w-3 h-3 text-indigo-600" /> : <ChevronDown className="w-3 h-3 text-indigo-600" />
                                ) : (
                                  <ChevronsUpDown className="w-3 h-3 text-slate-300" />
                                )}
                              </div>
                            </th>
                            <th className="py-2.5 px-3">Key Links</th>
                            <th className="py-2.5 px-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80">
                          {filteredFeatures.map((feat) => (
                            <tr
                              key={feat.id}
                              onClick={() => {
                                if (mode === "project") {
                                  router.push(`/${effectiveCreatorSlug}/${currentProject.slug}/${feat.slug}`);
                                } else {
                                  const el = document.getElementById(`feature-card-${feat.id}`);
                                  if (el) {
                                    el.scrollIntoView({ behavior: "smooth", block: "start" });
                                  }
                                }
                              }}
                              className={`${mode === "project" ? "hover:bg-slate-50/80 cursor-pointer" : ""} transition group`}
                            >
                              <td className="py-3 px-3 font-bold text-slate-900 max-w-[240px]">
                                <div className="group-hover:text-indigo-600 transition-colors line-clamp-2 leading-snug">
                                  {feat.title}
                                </div>
                                <div className="text-xs text-slate-500 font-normal truncate max-w-[220px] mt-0.5">
                                  {feat.summary}
                                </div>
                              </td>
                              {/* Compact Wrappable Stage Pill with Semantic Progress Dot */}
                              <td className="py-3 px-3">
                                <div className="inline-flex items-start gap-1.5 px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-slate-800 text-xs font-semibold max-w-[175px]">
                                  <span
                                    className={`w-2 h-2 rounded-full mt-1 ${getStageProgressDotClass(
                                      feat.fourQuestions.where.stageIndex,
                                      feat.fourQuestions.where.totalStages
                                    )} shrink-0`}
                                  />
                                  <span className="leading-snug">
                                    {feat.fourQuestions.where.stageName}{" "}
                                    <span className="text-slate-500 font-mono text-[11px] whitespace-nowrap">
                                      ({feat.fourQuestions.where.stageIndex + 1}/
                                      {feat.fourQuestions.where.totalStages})
                                    </span>
                                  </span>
                                </div>
                              </td>
                              {/* Owner Column Sizing & Truncation with Tooltip */}
                              <td className="py-3 px-3 text-xs text-slate-700 font-medium min-w-[110px] max-w-[170px]">
                                <div
                                  className="line-clamp-2 sm:line-clamp-3 leading-snug cursor-help"
                                  title={feat.fourQuestions.who}
                                >
                                  {feat.fourQuestions.who}
                                </div>
                              </td>
                              {/* Consolidated Timeline Column */}
                              <td className="py-3 px-3">
                                <div
                                  className="flex flex-wrap items-center gap-1.5 cursor-help"
                                  title={`Projected: ${formatDisplayDate(feat.fourQuestions.whenExpectDone)}${
                                    feat.fourQuestions.whenWantDone
                                      ? ` • Target Deadline: ${formatDisplayDate(feat.fourQuestions.whenWantDone)}`
                                      : ""
                                  }`}
                                >
                                  <span className="font-mono text-xs text-slate-900 font-bold shrink-0">
                                    {formatDisplayDate(feat.fourQuestions.whenExpectDone)}
                                  </span>
                                  <ScheduleHealthBadge feature={feat} />
                                </div>
                                {feat.fourQuestions.whenWantDone && (
                                  <div className="text-[10px] text-slate-400 font-mono mt-0.5 whitespace-nowrap">
                                    Target: {formatDisplayDate(feat.fourQuestions.whenWantDone)}
                                  </div>
                                )}
                              </td>
                              <td
                                className="py-3 px-3"
                                onClick={(e) => e.stopPropagation()}
                              >
                              <div className="flex flex-wrap items-center gap-1.5">
                                {(() => {
                                  const allLinks = dedupLinks(feat.links);
                                  const sorted = [...allLinks].sort((a, b) => {
                                    const aH = a.isHosted || a.url.startsWith("/docs/") ? 0 : 1;
                                    const bH = b.isHosted || b.url.startsWith("/docs/") ? 0 : 1;
                                    return aH - bH;
                                  });
                                  const visible = sorted.slice(0, 2);
                                  const remaining = sorted.length - visible.length;
                                  return (
                                    <>
                                      {visible.map((l) => (
                                        <LinkBadge key={l.id} link={l} />
                                      ))}
                                      {remaining > 0 && (
                                        <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-500">
                                          +{remaining} more
                                        </span>
                                      )}
                                      {allLinks.length === 0 && (
                                        <span className="text-xs text-slate-400">None</span>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>
                            </td>
                            <td
                              className="py-3 px-4 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => openEditor(feat)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs hover:border-slate-400 hover:text-slate-900 transition"
                                title="Edit feature stage & dates"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </div>
                )}
              </div>
            )}

        {/* Feature Cards with Flowchart / Gantt Views */}
        {displayFeatures.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-10 text-center bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3">
            <h3 className="text-base font-bold text-slate-900">
              No feature flows yet
            </h3>
            <p className="text-xs text-slate-500 max-w-sm">
              Add your first feature flowchart to start tracking development lifecycle stages.
            </p>
            {mode === "project" && (
              <button
                onClick={() => setShowNewFeatureModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Add Feature Flow</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Display Preference Toggle: at top of actual charts */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-600" />
                <h2 className="text-xs font-mono uppercase tracking-wider text-slate-800 font-bold">
                  {mode === "feature" ? "Feature Flow & Timeline" : "Feature Flows & Timelines"}
                </h2>
                <span className="text-xs font-mono text-slate-400">
                  ({displayFeatures.length} feature{displayFeatures.length === 1 ? "" : "s"})
                </span>
              </div>

              <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 shadow-2xs self-start sm:self-auto">
                <button
                  onClick={() => setViewMode("gantt")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    viewMode === "gantt"
                      ? "bg-indigo-600 text-white font-semibold shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  Gantt Timeline
                </button>
                <button
                  onClick={() => setViewMode("flowchart")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    viewMode === "flowchart"
                      ? "bg-indigo-600 text-white font-semibold shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <GitCommitHorizontal className="w-3.5 h-3.5" />
                  Stage Flowchart
                </button>
                <button
                  onClick={() => setViewMode("both")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    viewMode === "both"
                      ? "bg-indigo-600 text-white font-semibold shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  Combined View
                </button>
              </div>
            </div>

            {displayFeatures.map((feature) => (
            <section
              key={feature.id}
              id={`feature-card-${feature.id}`}
              className="scroll-mt-6 bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-sm hover:shadow-md transition"
            >
              {/* Feature Title & Quick Links Bar (Item 2.4: removed slug badge; Item 2.2: right-flushed actions) */}
              <div className="px-5 py-4 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    {feature.title}
                  </h3>
                  {feature.summary && (
                    <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                      {feature.summary}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 ml-auto">
                  {dedupLinks(feature.links).map((lnk) => (
                    <LinkBadge key={lnk.id} link={lnk} />
                  ))}
                  <button
                    onClick={() => openEditor(feature)}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs hover:border-slate-400 hover:text-slate-900 transition"
                  >
                    Update Stage / Links
                  </button>
                </div>
              </div>

              {/* The 4 Core Questions Strip (Item 2.5: consolidated; Item 2.8: advance & return buttons) */}
              <FourQuestionsCardRow
                feature={feature}
                onSelectStage={openEditor}
                onQuickAdvance={handleQuickAdvance}
                onQuickReturn={handleQuickReturn}
                onOpenEditModal={openEditor}
              />

              {/* Visualization Area: Flowchart and/or Gantt */}
              {(viewMode === "flowchart" || viewMode === "both") && (
                <div className="border-b border-slate-200/80">
                  <div className="px-5 pt-3 pb-1 flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-500 font-medium">
                    <span>Stage Flowchart</span>
                    <span className="text-indigo-600 font-semibold">
                      {feature.fourQuestions.where.percentComplete}% Complete
                    </span>
                  </div>
                  <FeatureFlowchartView
                    feature={feature}
                    onSelectStage={openEditor}
                  />
                </div>
              )}

              {(viewMode === "gantt" || viewMode === "both") && (
                <div>
                  <div className="px-5 pt-3 pb-1 flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-500 font-medium">
                    <span>Gantt Timeline</span>
                  </div>
                  <FeatureGanttView
                    feature={feature}
                    onSelectStage={openEditor}
                  />
                </div>
              )}
            </section>
          ))}
          </div>
        )}

        {/* Recent Agent & Architect Activity Feed */}
        {currentProject && currentProject.recentActivity.length > 0 && (
          <section className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs">
            <div className="flex items-center gap-2 mb-3">
              <Activity className="w-4 h-4 text-indigo-600" />
              <h3 className="text-xs font-mono uppercase tracking-wider text-slate-800 font-bold">
                Recent AI Agent &amp; Architect Updates
              </h3>
            </div>
            <div className="space-y-2">
              {currentProject.recentActivity.slice(0, 6).map((act) => (
                <div
                  key={act.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10px] uppercase font-bold ${
                        act.actorType === "agent"
                          ? "bg-purple-100 text-purple-700 border border-purple-200"
                          : "bg-sky-100 text-sky-700 border border-sky-200"
                      }`}
                    >
                      {act.actorType === "agent" ? "AI Agent" : "Architect"}
                    </span>
                    <span className="font-bold text-slate-800">
                      {act.actorName}:
                    </span>
                    <span className="text-slate-600">{act.details}</span>
                  </div>
                  <span
                    className="text-[11px] font-mono text-slate-400 shrink-0"
                    suppressHydrationWarning
                  >
                    {new Date(act.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
          </>
        )}
      </main>

      {/* MODAL 1: Stage & 4-Questions Quick Editor */}
      {editingFeature && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <span className="text-[11px] font-mono uppercase text-indigo-600 font-semibold">
                  Manual Status &amp; Stage Update
                </span>
                <h3 className="text-lg font-bold text-slate-900">
                  {editingFeature.title}
                </h3>
              </div>
              <button
                onClick={() => setEditingFeature(null)}
                className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:text-slate-800 hover:bg-slate-200 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveFeatureUpdate} className="space-y-4">
              {/* Stage */}
              <div>
                <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1.5">
                  Stage
                </label>
                <select
                  value={editingStageId}
                  onChange={(e) => {
                    const stgId = e.target.value;
                    setEditingStageId(stgId);
                    const stg = editingFeature.stages.find(
                      (s) => s.id === stgId
                    );
                    if (stg) {
                      setEditNotes(stg.notes || "");
                      setEditStartDate(
                        stg.actualStartDate || stg.plannedStartDate || ""
                      );
                      setEditEndDate(
                        stg.actualEndDate || stg.plannedEndDate || ""
                      );
                    }
                  }}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                >
                  {editingFeature.stages.map((s, i) => (
                    <option key={s.id} value={s.id}>
                      Stage {i + 1}: {s.name} ({s.status})
                    </option>
                  ))}
                </select>
              </div>

              {/* Current Owner */}
              <div>
                <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1.5">
                  Current Owner
                </label>
                <input
                  type="text"
                  value={editOwner}
                  onChange={(e) => setEditOwner(e.target.value)}
                  placeholder="e.g. India Dev Team, Lead Architect, Antigravity Agent"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>

              {/* Target & Projected Dates */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1.5">
                    Target Date
                  </label>
                  <input
                    type="date"
                    value={editTargetDate}
                    onChange={(e) => setEditTargetDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1.5">
                    Projected Date
                  </label>
                  <input
                    type="date"
                    value={editExpectedDate}
                    onChange={(e) => setEditExpectedDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                </div>
              </div>

              {/* Stage Gantt Dates & Status Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-xs font-mono text-slate-500 font-medium mb-1">
                    Stage Start Date (Gantt)
                  </label>
                  <input
                    type="date"
                    value={editStartDate}
                    onChange={(e) => setEditStartDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-800 font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono text-slate-500 font-medium mb-1">
                    Stage End Date (Gantt)
                  </label>
                  <input
                    type="date"
                    value={editEndDate}
                    onChange={(e) => setEditEndDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-800 font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono text-slate-600 font-medium mb-1">
                  Stage Notes / Handoff Summary
                </label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="e.g. Delivered design.md to dev team; prototype demo scheduled."
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>

              {/* Attach Resource Link (design.md, GitHub PR, Trello, Staging URL, or Hosted Markdown) */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs font-mono uppercase text-indigo-600 font-bold">
                    + Attach Resource Link or Hosted Markdown
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => setNewLinkMode("url")}
                      className={`px-2 py-0.5 rounded-md transition ${
                        newLinkMode === "url"
                          ? "bg-indigo-600 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      External URL
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewLinkMode("markdown")}
                      className={`px-2 py-0.5 rounded-md transition ${
                        newLinkMode === "markdown"
                          ? "bg-purple-600 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Host Markdown
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newLinkLabel}
                    onChange={(e) => setNewLinkLabel(e.target.value)}
                    placeholder={
                      newLinkMode === "markdown"
                        ? "Label (e.g. Architecture design.md)"
                        : "Label (e.g. design.md, PR #42)"
                    }
                    className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  {newLinkMode === "url" ? (
                    <input
                      type="url"
                      value={newLinkUrl}
                      onChange={(e) => setNewLinkUrl(e.target.value)}
                      placeholder="https://github.com/..."
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  ) : (
                    <input
                      type="text"
                      value={newDocFilename}
                      onChange={(e) => setNewDocFilename(e.target.value)}
                      placeholder="Filename (e.g. design.md)"
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  )}
                  <select
                    value={newLinkType}
                    onChange={(e) => setNewLinkType(e.target.value)}
                    className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="design_doc">Architecture / design.md</option>
                    <option value="github">GitHub PR / Branch</option>
                    <option value="preview_url">Test / Staging Server URL</option>
                    <option value="trello">Trello / Spec Card</option>
                    <option value="other">Other Link</option>
                  </select>
                </div>
                {newLinkMode === "markdown" && (
                  <textarea
                    rows={5}
                    value={newDocContent}
                    onChange={(e) => setNewDocContent(e.target.value)}
                    placeholder="# Architecture Design&#10;&#10;Paste Markdown content here to host it directly on KEYZOR..."
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingFeature(null)}
                  className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs"
                >
                  Save Status Update
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Agent Onboarding & GET /hello Skill Modal */}
      {showAgentModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <span className="text-[11px] font-mono uppercase text-amber-700 font-semibold">
                  Legacy • being retired
                </span>
                <h3 className="text-lg font-bold text-slate-900">
                  Legacy API keys
                </h3>
              </div>
              <button
                onClick={() => setShowAgentModal(false)}
                className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:text-slate-800 hover:bg-slate-200 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs text-slate-600 leading-relaxed">
              <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900">
                <span className="font-semibold">There&rsquo;s a better way now.</span> Use the{" "}
                <strong>Agents</strong> button to connect Claude Code, Gemini CLI, or Cursor with a browser sign-in: no key to paste, scoped to the projects you pick, and revocable any time. Keys below keep working until they&rsquo;re retired.
              </div>
              <p>
                Connect your AI coding agent (Antigravity, Claude Code, Cursor, etc.) to KEYZOR. The agent will fetch your workspace schema, build its local{" "}
                <code className="text-emerald-700 font-mono font-semibold">SKILL.md</code>, and proactively ask{" "}
                <strong className="text-slate-900">
                  &ldquo;Would you like to update the KEYZOR flowchart?&rdquo;
                </strong>{" "}
                whenever you brainstorm a feature, finish a <code className="font-mono">design.md</code>, demo a prototype, or open a PR.
              </p>

              <Link
                href="/account/agents"
                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
              >
                Manage connected agents →
              </Link>

              {outdatedSkillKeyCount > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                  <span className="font-semibold">
                    {outdatedSkillKeyCount} {outdatedSkillKeyCount === 1 ? "key is" : "keys are"} still in use by an agent.
                  </span>{" "}
                  Those agents are being asked to have you switch to the new browser sign-in. Use the Agents button to connect them; the keys keep working until then.
                </div>
              )}

              {activeApiKey ? (
                <>
                  <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase text-emerald-800 font-bold">
                        1-Click Agent Onboarding Prompt
                      </span>
                      <button
                        onClick={() => copyText(agentOnboardingPrompt, "agent-prompt")}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-xs transition"
                      >
                        {copiedId === "agent-prompt" ? (
                          <>
                            <Check className="w-3.5 h-3.5" /> Copied!
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" /> Copy Prompt
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="text-xs font-mono text-emerald-950 whitespace-pre-wrap break-all bg-white p-3 rounded-lg border border-emerald-200 shadow-2xs">
                      {agentOnboardingPrompt}
                    </pre>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                        <KeyRound className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Active Agent API Key:</span>
                        <code className="text-indigo-700 font-mono font-bold break-all">{activeApiKey}</code>
                      </div>
                      <button
                        onClick={() => copyText(activeApiKey, "raw-key")}
                        className="px-2 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-300 text-[11px] font-medium text-slate-700 shadow-2xs"
                      >
                        {copiedId === "raw-key" ? "Copied Key!" : "Copy Key"}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {activeApiKeyExpiresAt
                        ? `This key expires on ${new Date(activeApiKeyExpiresAt).toLocaleDateString()}. Generate a new one before then.`
                        : "New keys expire after 90 days."}
                    </p>
                    <div className="flex gap-2 pt-1">
                      <input
                        type="text"
                        value={newKeyLabel}
                        onChange={(e) => setNewKeyLabel(e.target.value)}
                        placeholder="Label for another key (optional)"
                        className="flex-1 bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                      >
                      </input>
                      <button
                        onClick={handleGenerateKey}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs"
                      >
                        Generate New Key
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="p-5 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-3 text-center">
                  <div className="w-10 h-10 rounded-xl bg-indigo-100 border border-indigo-200 flex items-center justify-center text-indigo-600 mx-auto">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-slate-900">
                      No API Key Active
                    </h4>
                    <p className="text-xs text-slate-600 max-w-md mx-auto">
                      Generate a secure, random API key to configure your agent and unlock the 1-click onboarding prompt.
                    </p>
                  </div>
                  <button
                    onClick={handleGenerateKey}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>Generate Agent Key</span>
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <a
                  href="/hello"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-indigo-600 hover:underline text-xs font-mono font-semibold"
                >
                  Open /hello Interactive Endpoint Page{" "}
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  onClick={() => setShowAgentModal(false)}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-white shadow-xs"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Share & Collaborate Modal */}
      {showShareModal && currentProject && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-indigo-600" />
                <div>
                  <span className="text-[11px] font-mono uppercase text-indigo-700 font-bold">
                    Project Sharing &amp; Collaboration
                  </span>
                  <h3 className="text-lg font-bold text-slate-900">
                    {currentProject.name}
                  </h3>
                </div>
              </div>
              <button
                onClick={() => setShowShareModal(false)}
                className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:text-slate-800 hover:bg-slate-200 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Navigation Tabs */}
            <div className="flex border-b border-slate-200 gap-1 pb-1">
              <button
                onClick={() => setShareModalTab("collaborate")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  shareModalTab === "collaborate"
                    ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Invite Link &amp; Code</span>
              </button>
              <button
                onClick={() => setShareModalTab("members")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  shareModalTab === "members"
                    ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>
                  Team ({currentProject.collaborators?.length || 1})
                </span>
              </button>
              {isOwner && (
                <button
                  onClick={() => setShareModalTab("requests")}
                  className={`relative px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                    shareModalTab === "requests"
                      ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Requests ({currentProject.pendingRequestsCount || 0})</span>
                  {currentProject.pendingRequestsCount && currentProject.pendingRequestsCount > 0 ? (
                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping absolute top-1 right-1" />
                  ) : null}
                </button>
              )}
              <button
                onClick={() => setShareModalTab("stakeholder")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  shareModalTab === "stakeholder"
                    ? "bg-purple-50 text-purple-700 border border-purple-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
                <span>Stakeholder Link</span>
              </button>
            </div>

            {/* TAB 1: Invite Collaborators */}
            {shareModalTab === "collaborate" && (
              <div className="space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Invite other architects and developers to collaborate on this project. Collaborators can create features, update stages, link design docs, and connect their own AI coding agents.
                </p>

                {currentProject.inviteCode ? (
                  <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-3">
                    <div>
                      <div className="text-[11px] font-mono text-indigo-900 font-bold mb-1">
                        DIRECT INVITE LINK (SLACK / EMAIL)
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          readOnly
                          value={inviteUrl}
                          className="flex-1 bg-white border border-indigo-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-800 shadow-2xs"
                        />
                        <button
                          onClick={() => copyText(inviteUrl, "invite-url")}
                          className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 shrink-0 shadow-xs"
                        >
                          {copiedId === "invite-url" ? (
                            <>
                              <Check className="w-3.5 h-3.5" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" /> Copy Link
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-indigo-100 flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-mono text-indigo-900 font-bold">
                            ACTIVE SHORT CODE
                          </span>
                          {(() => {
                            const active = currentProject.invites?.find(
                              (i) => i.code === currentProject.inviteCode
                            );
                            if (!active?.expiresAt) return null;
                            const diffDays = Math.max(
                              0,
                              Math.ceil(
                                (new Date(active.expiresAt).getTime() - Date.now()) /
                                  (1000 * 60 * 60 * 24)
                              )
                            );
                            return (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-100 text-indigo-800">
                                <Clock className="w-3 h-3 text-indigo-600" />
                                Expires in {diffDays}d
                              </span>
                            );
                          })()}
                        </div>
                        <div className="text-xs text-slate-500">
                          Teammates can paste this into &ldquo;Join Project&rdquo;
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-sm text-indigo-800 bg-white px-3 py-1.5 rounded-lg border border-indigo-200 tracking-wider">
                          {currentProject.inviteCode}
                        </span>
                        <button
                          onClick={() =>
                            copyText(currentProject.inviteCode || "", "invite-code")
                          }
                          className="p-1.5 rounded-lg bg-white border border-indigo-200 text-indigo-700 hover:bg-indigo-50 text-xs font-semibold shadow-2xs"
                          title="Copy Code"
                        >
                          {copiedId === "invite-code" ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isOwner && (
                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-indigo-100">
                        <button
                          onClick={handleRotateInviteCode}
                          className="px-3 py-1.5 rounded-lg bg-white hover:bg-amber-50 text-xs font-semibold text-amber-800 border border-amber-300 shadow-2xs transition"
                          title="Deactivates current code and generates a new 7-day random code"
                        >
                          Rotate Code
                        </button>
                        <button
                          onClick={() => handleDeactivateInviteCode()}
                          className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 border border-rose-200 shadow-2xs transition flex items-center gap-1.5"
                          title="Immediately deactivates all active invite codes"
                        >
                          <Ban className="w-3.5 h-3.5" /> Deactivate Code
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-center space-y-3">
                    <p className="text-xs text-slate-600">
                      There are no active invite codes for this project. Invite codes expire after 7 days or can be deactivated at any time.
                    </p>
                    {isOwner && (
                      <button
                        onClick={handleRotateInviteCode}
                        className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition inline-flex items-center gap-2"
                      >
                        <Plus className="w-3.5 h-3.5" /> Generate Invite Code (7-Day Expiry)
                      </button>
                    )}
                  </div>
                )}

                {/* Invite History */}
                {currentProject.invites && currentProject.invites.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <div className="text-[11px] font-mono font-bold text-slate-500 uppercase tracking-wider">
                      Invite Code History
                    </div>
                    <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 max-h-48 overflow-y-auto bg-white">
                      {currentProject.invites.map((inv) => {
                        const isExpired = inv.isExpired;
                        const isActive = inv.isActive && !isExpired;
                        return (
                          <div
                            key={inv.id}
                            className="p-2.5 flex items-center justify-between text-xs hover:bg-slate-50 transition"
                          >
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-bold text-slate-800">
                                  {inv.code}
                                </span>
                                {isActive ? (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                                    Active
                                  </span>
                                ) : isExpired ? (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800">
                                    Expired
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-500">
                                    Deactivated
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-400 flex items-center gap-2">
                                <span>
                                  {inv.usesCount} {inv.usesCount === 1 ? "use" : "uses"}
                                </span>
                                <span>•</span>
                                <span>Created {new Date(inv.createdAt).toLocaleDateString()}</span>
                                {inv.expiresAt && (
                                  <>
                                    <span>•</span>
                                    <span>
                                      {isExpired
                                        ? `Expired ${new Date(inv.expiresAt).toLocaleDateString()}`
                                        : `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            {isOwner && isActive && (
                              <button
                                onClick={() => handleDeactivateInviteCode(inv.id)}
                                className="px-2 py-1 rounded text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition shrink-0"
                                title="Deactivate this invite code immediately"
                              >
                                Deactivate
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Team Members */}
            {shareModalTab === "members" && (
              <div className="space-y-3 max-h-72 overflow-y-auto">
                <p className="text-xs text-slate-600">
                  Active members collaborating on this project:
                </p>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {currentProject.collaborators &&
                  currentProject.collaborators.length > 0 ? (
                    currentProject.collaborators.map((c) => (
                      <div
                        key={c.id}
                        className="p-3 bg-white flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center font-bold text-slate-700 uppercase">
                            {c.name.slice(0, 2) || "CO"}
                          </div>
                          <div>
                            <div className="font-semibold text-slate-900">
                              {c.name}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {c.email || "Collaborator"}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                              c.role === "owner"
                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                : "bg-blue-50 text-blue-800 border-blue-200"
                            }`}
                          >
                            {c.role === "owner" ? "Owner" : "Editor"}
                          </span>
                          {isOwner && c.role !== "owner" && (
                            <button
                              onClick={() => handleRemoveCollaborator(c.userId)}
                              className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                              title="Remove Collaborator"
                            >
                              <UserX className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="p-4 text-center text-xs text-slate-400">
                      No collaborators found.
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: Access Requests */}
            {shareModalTab === "requests" && isOwner && (
              <div className="space-y-3 max-h-72 overflow-y-auto">
                <p className="text-xs text-slate-600">
                  Users who requested access to this project:
                </p>
                {currentProject.pendingRequests &&
                currentProject.pendingRequests.length > 0 ? (
                  <div className="space-y-2">
                    {currentProject.pendingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-900">
                            {req.userName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {req.userEmail}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() =>
                              handleReviewRequest(req.id, "approved")
                            }
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-2xs"
                          >
                            Approve
                          </button>
                          <button
                            onClick={() =>
                              handleReviewRequest(req.id, "rejected")
                            }
                            className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-rose-700 border border-rose-200 font-semibold text-xs shadow-2xs"
                          >
                            Deny
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-6 text-center rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                    No pending access requests.
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: Stakeholder Presentation Link */}
            {shareModalTab === "stakeholder" && (
              <div className="space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Share this encrypted link with your CEO, client, or external leads so they can view the live{" "}
                  <strong className="text-slate-900">Gantt Chart</strong>,{" "}
                  <strong className="text-slate-900">Stage Flowchart</strong>, and{" "}
                  <strong className="text-slate-900">Executive Overview &amp; Milestones</strong> in read-only presentation mode without logging in.
                </p>

                {currentProject.shareEnabled ? (
                  <div className="p-3.5 rounded-xl bg-purple-50/60 border border-purple-200 space-y-2.5">
                    <div className="text-[11px] font-mono text-purple-900 font-bold flex items-center justify-between">
                      <span>ENCRYPTED SHARE URL (ACTIVE)</span>
                      <a
                        href={shareUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-semibold"
                      >
                        Preview Stakeholder View <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        readOnly
                        value={shareUrl}
                        className="flex-1 bg-white border border-purple-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-800 shadow-2xs"
                      />
                      <button
                        onClick={() => copyText(shareUrl, "share-url")}
                        className="px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 shrink-0 shadow-xs"
                      >
                        {copiedId === "share-url" ? (
                          <>
                            <Check className="w-3.5 h-3.5" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" /> Copy Link
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
                    Read-only stakeholder sharing is currently disabled for this project. All encrypted links are blocked.
                  </div>
                )}

                {isOwner && (
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() =>
                        handleShareSettings({
                          shareEnabled: !currentProject.shareEnabled,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 border border-slate-300 shadow-2xs"
                    >
                      {currentProject.shareEnabled
                        ? "Disable Share Link"
                        : "Enable Share Link"}
                    </button>
                    <button
                      onClick={() => handleShareSettings({ rotateToken: true })}
                      className="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-800 border border-amber-300 shadow-2xs"
                      title="Generates a new AES-256-GCM encrypted link and immediately invalidates old links"
                    >
                      Rotate &amp; Revoke Old Link
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end pt-3 border-t border-slate-200">
              <button
                onClick={() => setShowShareModal(false)}
                className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: Create New Feature Flowchart */}
      {showNewFeatureModal && currentProject && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <span className="text-[11px] font-mono uppercase text-indigo-600 font-bold">
                  Brainstorming / New Flow
                </span>
                <h3 className="text-lg font-bold text-slate-900">
                  Create Feature Flowchart in {currentProject.name}
                </h3>
              </div>
              <button
                onClick={() => setShowNewFeatureModal(false)}
                className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:text-slate-800 hover:bg-slate-200 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateFeature} className="space-y-3.5">
              <div>
                <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1">
                  Feature / Mini-Project Title *
                </label>
                <input
                  type="text"
                  required
                  value={newFeatTitle}
                  onChange={(e) => setNewFeatTitle(e.target.value)}
                  placeholder="e.g. Multi-Region Failover Router"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>

              <div>
                <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1">
                  Scope Summary
                </label>
                <textarea
                  rows={2}
                  value={newFeatSummary}
                  onChange={(e) => setNewFeatSummary(e.target.value)}
                  placeholder="Brief description of what we're building..."
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>

              <div>
                <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1">
                  Current Owner
                </label>
                <input
                  type="text"
                  value={newFeatOwner}
                  onChange={(e) => setNewFeatOwner(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1">
                    Target Date
                  </label>
                  <input
                    type="date"
                    value={newFeatTargetDate}
                    onChange={(e) => setNewFeatTargetDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1">
                    Projected Date
                  </label>
                  <input
                    type="date"
                    value={newFeatExpectedDate}
                    onChange={(e) => setNewFeatExpectedDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono text-slate-500 font-medium mb-1">
                  Custom Stages (Optional — comma-separated; leave blank for default 7-stage Architect Lifecycle)
                </label>
                <input
                  type="text"
                  value={newFeatCustomStages}
                  onChange={(e) => setNewFeatCustomStages(e.target.value)}
                  placeholder="Default: Brainstorming, design.md, Handed to Dev, Prototype Demo, Dev Deploy, Bugfixes, Prod"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewFeatureModal(false)}
                  className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs"
                >
                  Create Flowchart
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: Create New Project */}
      {showNewProjectModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-lg font-bold text-slate-900">Create New Project</h3>
              <button
                onClick={() => setShowNewProjectModal(false)}
                className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:text-slate-800 hover:bg-slate-200 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateProject} className="space-y-3.5">
              <div>
                <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1">
                  Project Name *
                </label>
                <input
                  type="text"
                  required
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder="e.g. Mobile App v3 Rebuild"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>
              <div>
                <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={newProjDesc}
                  onChange={(e) => setNewProjDesc(e.target.value)}
                  placeholder="High-level architectural goals..."
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>
              {createProjectError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  <span>{createProjectError}</span>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewProjectModal(false)}
                  className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs"
                >
                  Create Project
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 6: Join or Request Project */}
      {showJoinModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-indigo-600" />
                <h3 className="text-lg font-bold text-slate-900">
                  Join or Request Project
                </h3>
              </div>
              <button
                onClick={() => setShowJoinModal(false)}
                className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:text-slate-800 hover:bg-slate-200 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Sub-tabs */}
            <div className="flex border-b border-slate-200 gap-1 pb-1">
              <button
                onClick={() => {
                  setJoinModalTab("code");
                  setJoinErrorMessage(null);
                  setJoinMessage(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  joinModalTab === "code"
                    ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Enter Invite Code
              </button>
              <button
                onClick={() => {
                  setJoinModalTab("request");
                  setJoinErrorMessage(null);
                  setJoinMessage(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  joinModalTab === "request"
                    ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Request Access by Slug
              </button>
            </div>

            {joinMessage && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{joinMessage}</span>
              </div>
            )}

            {joinErrorMessage && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{joinErrorMessage}</span>
              </div>
            )}

            {joinModalTab === "code" ? (
              <form onSubmit={handleJoinWithCode} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1">
                    Project Invite Code *
                  </label>
                  <input
                    type="text"
                    required
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                    placeholder="e.g. KZ-7X9B2"
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs uppercase tracking-wider"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Ask the project owner for their 5-character project invite code.
                  </p>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowJoinModal(false)}
                    className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isLoading || !joinCodeInput.trim()}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold shadow-xs"
                  >
                    {isLoading ? "Joining..." : "Join Project"}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleRequestAccess} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-mono uppercase text-slate-600 font-semibold mb-1">
                    Project Slug or ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={requestSlugInput}
                    onChange={(e) => setRequestSlugInput(e.target.value)}
                    placeholder="e.g. keyzor-product-roadmap"
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    The project owner will receive an access request notification in their dashboard.
                  </p>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowJoinModal(false)}
                    className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isLoading || !requestSlugInput.trim()}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold shadow-xs"
                  >
                    {isLoading ? "Submitting..." : "Submit Access Request"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL 7: Delete Project Confirmation */}
      {showDeleteProjectConfirm && currentProject && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-rose-200 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-2.5 text-rose-600">
              <Trash2 className="w-5 h-5 shrink-0" />
              <h3 className="text-lg font-bold text-slate-900">
                Delete Project &lsquo;{currentProject.name}&rsquo;?
              </h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              This action is permanent and can only be performed by the project owner. It will permanently delete this project, all associated feature flowcharts, Gantt schedules, resource links, and access history.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowDeleteProjectConfirm(false)}
                className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteProject}
                disabled={isLoading}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs"
              >
                {isLoading ? "Deleting..." : "Permanently Delete Project"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 8: User Settings / Change Username */}
      {showUserModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Account Handle &amp; Settings
                </h3>
                <p className="text-xs text-slate-500">
                  Your handle forms the base URL for all your projects and features.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUserModal(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateUsername} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Username Handle
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-xs font-mono text-slate-400">
                    @
                  </span>
                  <input
                    type="text"
                    value={newUsernameInput}
                    onChange={(e) =>
                      setNewUsernameInput(
                        e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "")
                      )
                    }
                    placeholder="e.g. peetar"
                    className="w-full pl-7 pr-3 py-2 text-xs font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                    required
                  />
                </div>
                <p className="text-[11px] text-slate-400">
                  URL preview:{" "}
                  <span className="font-mono text-indigo-600">
                    keyzor.vercel.app/{newUsernameInput || "username"}/[project]
                  </span>
                </p>
              </div>

              {userUpdateError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
                  {userUpdateError}
                </div>
              )}

              {userUpdateSuccess && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 font-medium">
                  {userUpdateSuccess}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowUserModal(false)}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 shadow-2xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isUpdatingUsername ||
                    !newUsernameInput.trim() ||
                    newUsernameInput.trim() === currentUsername
                  }
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold shadow-xs"
                >
                  {isUpdatingUsername ? "Saving..." : "Save Handle"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
