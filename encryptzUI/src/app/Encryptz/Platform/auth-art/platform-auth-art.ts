import { Component } from '@angular/core';

interface Node {
  label: string;
  icon: string;
  /** centre, in the 520 x 320 drawing */
  x: number;
  y: number;
}

const W = 520;
const H = 320;
const CX = W / 2;
const CY = H / 2;

/** What the console runs, around it in the drawing. */
const NODES: Node[] = [
  { label: 'Tenants', icon: 'domain', x: 92, y: 58 },
  { label: 'Plans', icon: 'workspace_premium', x: 428, y: 58 },
  { label: 'Databases', icon: 'storage', x: 62, y: 160 },
  { label: 'Licences', icon: 'badge', x: 458, y: 160 },
  { label: 'Audit log', icon: 'fact_check', x: 92, y: 262 },
  { label: 'Support', icon: 'support_agent', x: 428, y: 262 },
];

const POINTS = [
  { icon: 'verified_user', title: 'Two-step sign-in', sub: 'Password and a code by e-mail' },
  { icon: 'history', title: 'Every change recorded', sub: 'Who, what and when' },
  { icon: 'account_tree', title: 'Every tenant and branch', sub: 'Kept apart, run from one place' },
];

/**
 * The left panel of the console sign-in and set-password pages: what the console is for, drawn
 * as the console joined to what it runs. Flat navy like the console sidebar; hidden on phones.
 */
@Component({
  selector: 'app-platform-auth-art',
  standalone: true,
  templateUrl: './platform-auth-art.html',
  styleUrl: './platform-auth-art.scss',
})
export class PlatformAuthArtComponent {
  readonly w = W;
  readonly h = H;
  readonly cx = CX;
  readonly cy = CY;
  readonly nodes = NODES;
  readonly points = POINTS;

  left(n: Node): string {
    return `${(n.x / W) * 100}%`;
  }

  top(n: Node): string {
    return `${(n.y / H) * 100}%`;
  }
}
