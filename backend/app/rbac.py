from dataclasses import dataclass

# Fine-grained permission catalog
PERM_PROJECT_READ = "project:read"
PERM_PROJECT_MANAGE = "project:manage"
PERM_MEMBER_INVITE = "member:invite"
PERM_MEMBER_MANAGE_ROLES = "member:manage_roles"
PERM_WEBHOOK_MANAGE = "webhook:manage"
PERM_CONTRACT_READ = "contract:read"
PERM_CONTRACT_WRITE = "contract:write"
PERM_TASK_READ = "task:read"
PERM_TASK_DRAFT = "task:draft"
PERM_TASK_MANAGE = "task:manage"
PERM_TASK_PUBLISH = "task:publish"
PERM_TASK_WAIVE_SCOPE = "task:waive_scope"
PERM_TASK_RELEASE_LEASE = "task:release_lease"
PERM_TASK_CLAIM = "task:claim"
PERM_TASK_SUBMIT = "task:submit"
PERM_TASK_REVIEW = "task:review"
PERM_TASK_APPROVE = "task:approve"
PERM_AUDIT_READ = "audit:read"

ALL_PERMISSIONS: list[str] = [
    PERM_PROJECT_READ,
    PERM_PROJECT_MANAGE,
    PERM_MEMBER_INVITE,
    PERM_MEMBER_MANAGE_ROLES,
    PERM_WEBHOOK_MANAGE,
    PERM_CONTRACT_READ,
    PERM_CONTRACT_WRITE,
    PERM_TASK_READ,
    PERM_TASK_DRAFT,
    PERM_TASK_MANAGE,
    PERM_TASK_PUBLISH,
    PERM_TASK_WAIVE_SCOPE,
    PERM_TASK_RELEASE_LEASE,
    PERM_TASK_CLAIM,
    PERM_TASK_SUBMIT,
    PERM_TASK_REVIEW,
    PERM_TASK_APPROVE,
    PERM_AUDIT_READ,
]

ROLE_PERMISSIONS: dict[str, set[str]] = {
    "owner": set(ALL_PERMISSIONS),
    "pm": {
        PERM_PROJECT_READ,
        PERM_MEMBER_INVITE,
        PERM_CONTRACT_READ,
        PERM_CONTRACT_WRITE,
        PERM_TASK_READ,
        PERM_TASK_DRAFT,
        PERM_TASK_MANAGE,
        PERM_TASK_PUBLISH,
        PERM_TASK_WAIVE_SCOPE,
        PERM_TASK_RELEASE_LEASE,
        PERM_TASK_CLAIM,
        PERM_TASK_SUBMIT,
        PERM_TASK_REVIEW,
        PERM_TASK_APPROVE,
        PERM_AUDIT_READ,
    },
    "contributor": {
        PERM_PROJECT_READ,
        PERM_CONTRACT_READ,
        PERM_TASK_READ,
        PERM_TASK_DRAFT,
        PERM_TASK_CLAIM,
        PERM_TASK_SUBMIT,
        PERM_AUDIT_READ,
    },
    "reviewer": {
        PERM_PROJECT_READ,
        PERM_CONTRACT_READ,
        PERM_TASK_READ,
        PERM_TASK_REVIEW,
        PERM_TASK_APPROVE,
        PERM_AUDIT_READ,
    },
}

VALID_ROLES = set(ROLE_PERMISSIONS.keys())


def compute_member_permissions(roles: list[str], custom_permissions: list[str] | None = None) -> set[str]:
    perms: set[str] = set()
    for role in roles:
        perms |= ROLE_PERMISSIONS.get(role, set())
    if custom_permissions:
        perms |= set(custom_permissions)
    return perms


def compute_effective_permissions(
    roles: list[str],
    custom_permissions: list[str] | None,
    token_permission_overrides: list[str] | None,
) -> set[str]:
    member_perms = compute_member_permissions(roles, custom_permissions)
    if token_permission_overrides is None:
        return member_perms
    # Strict narrowing: agent token can never exceed member's permissions
    return member_perms & set(token_permission_overrides)


@dataclass
class ActorContext:
    user_id: str
    email: str
    display_name: str
    project_id: str | None = None
    roles: list[str] | None = None
    permissions: set[str] | None = None
    agent_token_id: str | None = None
    agent_name: str | None = None

    @property
    def is_agent(self) -> bool:
        return self.agent_token_id is not None

    def has_permission(self, permission: str) -> bool:
        return self.permissions is not None and permission in self.permissions
