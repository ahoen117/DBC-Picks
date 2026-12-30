export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      audit_log: {
        Row: {
          action: string;
          actor_user_id: string | null;
          created_at: string;
          details: NonNullable<Json>;
          id: number;
          league_id: string;
          target_id: string | null;
          target_type: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_user_id?: string | null;
          created_at?: string;
          details?: NonNullable<Json>;
          id?: never;
          league_id: string;
          target_id?: string | null;
          target_type?: string | null;
        };
        Update: {
          action?: string;
          actor_user_id?: string | null;
          created_at?: string;
          details?: NonNullable<Json>;
          id?: never;
          league_id?: string;
          target_id?: string | null;
          target_type?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "audit_log_league_id_fkey";
            columns: ["league_id"];
            isOneToOne: false;
            referencedRelation: "leagues";
            referencedColumns: ["id"];
          },
        ];
      };
      draft_turns: {
        Row: {
          completed_at: string | null;
          expires_at: string | null;
          id: string;
          league_id: string;
          league_race_id: string;
          member_id: string;
          skipped_at: string | null;
          started_at: string | null;
          status: string;
          turn_order: number;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          expires_at?: string | null;
          id?: string;
          league_id: string;
          league_race_id: string;
          member_id: string;
          skipped_at?: string | null;
          started_at?: string | null;
          status?: string;
          turn_order: number;
        };
        Update: {
          completed_at?: string | null;
          expires_at?: string | null;
          id?: string;
          league_id?: string;
          league_race_id?: string;
          member_id?: string;
          skipped_at?: string | null;
          started_at?: string | null;
          status?: string;
          turn_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: "draft_turns_league_race_id_league_id_fkey";
            columns: ["league_race_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_races";
            referencedColumns: ["id", "league_id"];
          },
          {
            foreignKeyName: "draft_turns_league_race_id_league_id_fkey";
            columns: ["league_race_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_schedule";
            referencedColumns: ["league_race_id", "league_id"];
          },
          {
            foreignKeyName: "draft_turns_member_id_league_id_fkey";
            columns: ["member_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id", "league_id"];
          },
        ];
      };
      driver_provider_ids: {
        Row: {
          driver_id: string;
          external_id: string;
          metadata: NonNullable<Json>;
          provider: string;
        };
        ComputedFields: never;
        Insert: {
          driver_id: string;
          external_id: string;
          metadata?: NonNullable<Json>;
          provider: string;
        };
        Update: {
          driver_id?: string;
          external_id?: string;
          metadata?: NonNullable<Json>;
          provider?: string;
        };
        Relationships: [
          {
            foreignKeyName: "driver_provider_ids_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
        ];
      };
      drivers: {
        Row: {
          car_number: string | null;
          created_at: string;
          full_name: string;
          id: string;
          is_active: boolean;
          roster_locked: boolean;
          short_name: string | null;
          team: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          car_number?: string | null;
          created_at?: string;
          full_name: string;
          id?: string;
          is_active?: boolean;
          roster_locked?: boolean;
          short_name?: string | null;
          team?: string | null;
          updated_at?: string;
        };
        Update: {
          car_number?: string | null;
          created_at?: string;
          full_name?: string;
          id?: string;
          is_active?: boolean;
          roster_locked?: boolean;
          short_name?: string | null;
          team?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      email_preferences: {
        Row: {
          lock_reminder: boolean;
          results: boolean;
          skipped: boolean;
          turn_expiring: boolean;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          lock_reminder?: boolean;
          results?: boolean;
          skipped?: boolean;
          turn_expiring?: boolean;
          user_id: string;
        };
        Update: {
          lock_reminder?: boolean;
          results?: boolean;
          skipped?: boolean;
          turn_expiring?: boolean;
          user_id?: string;
        };
        Relationships: [];
      };
      invites: {
        Row: {
          claim_member_id: string | null;
          created_at: string;
          created_by: string | null;
          email: string | null;
          expires_at: string;
          id: string;
          league_id: string;
          max_uses: number;
          revoked_at: string | null;
          role: string;
          token_hash: string;
          use_count: number;
        };
        ComputedFields: never;
        Insert: {
          claim_member_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          email?: string | null;
          expires_at: string;
          id?: string;
          league_id: string;
          max_uses?: number;
          revoked_at?: string | null;
          role?: string;
          token_hash: string;
          use_count?: number;
        };
        Update: {
          claim_member_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          email?: string | null;
          expires_at?: string;
          id?: string;
          league_id?: string;
          max_uses?: number;
          revoked_at?: string | null;
          role?: string;
          token_hash?: string;
          use_count?: number;
        };
        Relationships: [
          {
            foreignKeyName: "invites_claim_member_id_league_id_fkey";
            columns: ["claim_member_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id", "league_id"];
          },
          {
            foreignKeyName: "invites_league_id_fkey";
            columns: ["league_id"];
            isOneToOne: false;
            referencedRelation: "leagues";
            referencedColumns: ["id"];
          },
        ];
      };
      job_runs: {
        Row: {
          details: NonNullable<Json>;
          error: string | null;
          finished_at: string | null;
          id: number;
          job_name: string;
          started_at: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          details?: NonNullable<Json>;
          error?: string | null;
          finished_at?: string | null;
          id?: never;
          job_name: string;
          started_at?: string;
          status?: string;
        };
        Update: {
          details?: NonNullable<Json>;
          error?: string | null;
          finished_at?: string | null;
          id?: never;
          job_name?: string;
          started_at?: string;
          status?: string;
        };
        Relationships: [];
      };
      league_races: {
        Row: {
          draft_opens_at: string | null;
          id: string;
          is_enabled: boolean;
          league_id: string;
          league_season_id: string;
          locked_at: string | null;
          locks_at_override: string | null;
          opened_at: string | null;
          order_is_manual: boolean;
          race_id: string;
          scored_at: string | null;
          scored_results_version: number | null;
          season_id: string;
          segment_id: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          draft_opens_at?: string | null;
          id?: string;
          is_enabled?: boolean;
          league_id: string;
          league_season_id: string;
          locked_at?: string | null;
          locks_at_override?: string | null;
          opened_at?: string | null;
          order_is_manual?: boolean;
          race_id: string;
          scored_at?: string | null;
          scored_results_version?: number | null;
          season_id: string;
          segment_id: string;
          status?: string;
        };
        Update: {
          draft_opens_at?: string | null;
          id?: string;
          is_enabled?: boolean;
          league_id?: string;
          league_season_id?: string;
          locked_at?: string | null;
          locks_at_override?: string | null;
          opened_at?: string | null;
          order_is_manual?: boolean;
          race_id?: string;
          scored_at?: string | null;
          scored_results_version?: number | null;
          season_id?: string;
          segment_id?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "league_races_league_season_id_league_id_fkey";
            columns: ["league_season_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_seasons";
            referencedColumns: ["id", "league_id"];
          },
          {
            foreignKeyName: "league_races_league_season_id_season_id_fkey";
            columns: ["league_season_id", "season_id"];
            isOneToOne: false;
            referencedRelation: "league_seasons";
            referencedColumns: ["id", "season_id"];
          },
          {
            foreignKeyName: "league_races_race_id_season_id_fkey";
            columns: ["race_id", "season_id"];
            isOneToOne: false;
            referencedRelation: "races";
            referencedColumns: ["id", "season_id"];
          },
          {
            foreignKeyName: "league_races_segment_id_league_season_id_fkey";
            columns: ["segment_id", "league_season_id"];
            isOneToOne: false;
            referencedRelation: "segments";
            referencedColumns: ["id", "league_season_id"];
          },
        ];
      };
      league_season_members: {
        Row: {
          initial_pick_order: number | null;
          joined_at: string;
          league_id: string;
          league_season_id: string;
          member_id: string;
        };
        ComputedFields: never;
        Insert: {
          initial_pick_order?: number | null;
          joined_at?: string;
          league_id: string;
          league_season_id: string;
          member_id: string;
        };
        Update: {
          initial_pick_order?: number | null;
          joined_at?: string;
          league_id?: string;
          league_season_id?: string;
          member_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "league_season_members_league_season_id_league_id_fkey";
            columns: ["league_season_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_seasons";
            referencedColumns: ["id", "league_id"];
          },
          {
            foreignKeyName: "league_season_members_member_id_league_id_fkey";
            columns: ["member_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id", "league_id"];
          },
        ];
      };
      league_seasons: {
        Row: {
          created_at: string;
          extra_rules: NonNullable<Json>;
          id: string;
          league_id: string;
          return_driver_if_not_raced: boolean;
          season_id: string;
          status: string;
          turn_limit_minutes: number;
          updated_at: string;
          winner_bonus: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          extra_rules?: NonNullable<Json>;
          id?: string;
          league_id: string;
          return_driver_if_not_raced?: boolean;
          season_id: string;
          status?: string;
          turn_limit_minutes?: number;
          updated_at?: string;
          winner_bonus?: number;
        };
        Update: {
          created_at?: string;
          extra_rules?: NonNullable<Json>;
          id?: string;
          league_id?: string;
          return_driver_if_not_raced?: boolean;
          season_id?: string;
          status?: string;
          turn_limit_minutes?: number;
          updated_at?: string;
          winner_bonus?: number;
        };
        Relationships: [
          {
            foreignKeyName: "league_seasons_league_id_fkey";
            columns: ["league_id"];
            isOneToOne: false;
            referencedRelation: "leagues";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "league_seasons_season_id_fkey";
            columns: ["season_id"];
            isOneToOne: false;
            referencedRelation: "seasons";
            referencedColumns: ["id"];
          },
        ];
      };
      leagues: {
        Row: {
          archived_at: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          name: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          name: string;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          name?: string;
        };
        Relationships: [];
      };
      members: {
        Row: {
          display_name: string;
          id: string;
          joined_at: string;
          league_id: string;
          removed_at: string | null;
          role: string;
          status: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          display_name: string;
          id?: string;
          joined_at?: string;
          league_id: string;
          removed_at?: string | null;
          role?: string;
          status?: string;
          user_id?: string | null;
        };
        Update: {
          display_name?: string;
          id?: string;
          joined_at?: string;
          league_id?: string;
          removed_at?: string | null;
          role?: string;
          status?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "members_league_id_fkey";
            columns: ["league_id"];
            isOneToOne: false;
            referencedRelation: "leagues";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          attempts: number;
          claimed_at: string | null;
          created_at: string;
          dedupe_key: string;
          id: string;
          kind: string;
          last_error: string | null;
          league_id: string | null;
          payload: NonNullable<Json>;
          send_after: string;
          sent_at: string | null;
          status: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          claimed_at?: string | null;
          created_at?: string;
          dedupe_key: string;
          id?: string;
          kind: string;
          last_error?: string | null;
          league_id?: string | null;
          payload?: NonNullable<Json>;
          send_after?: string;
          sent_at?: string | null;
          status?: string;
          user_id: string;
        };
        Update: {
          attempts?: number;
          claimed_at?: string | null;
          created_at?: string;
          dedupe_key?: string;
          id?: string;
          kind?: string;
          last_error?: string | null;
          league_id?: string | null;
          payload?: NonNullable<Json>;
          send_after?: string;
          sent_at?: string | null;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_league_id_fkey";
            columns: ["league_id"];
            isOneToOne: false;
            referencedRelation: "leagues";
            referencedColumns: ["id"];
          },
        ];
      };
      picks: {
        Row: {
          driver_id: string;
          driver_returned: boolean;
          driver_returned_reason: string | null;
          id: string;
          league_id: string;
          league_race_id: string;
          league_season_id: string;
          member_id: string;
          picked_at: string;
          picked_by: string | null;
          segment_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          driver_id: string;
          driver_returned?: boolean;
          driver_returned_reason?: string | null;
          id?: string;
          league_id: string;
          league_race_id: string;
          league_season_id: string;
          member_id: string;
          picked_at?: string;
          picked_by?: string | null;
          segment_id: string;
          updated_at?: string;
        };
        Update: {
          driver_id?: string;
          driver_returned?: boolean;
          driver_returned_reason?: string | null;
          id?: string;
          league_id?: string;
          league_race_id?: string;
          league_season_id?: string;
          member_id?: string;
          picked_at?: string;
          picked_by?: string | null;
          segment_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "picks_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "picks_league_race_id_league_id_fkey";
            columns: ["league_race_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_races";
            referencedColumns: ["id", "league_id"];
          },
          {
            foreignKeyName: "picks_league_race_id_league_id_fkey";
            columns: ["league_race_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_schedule";
            referencedColumns: ["league_race_id", "league_id"];
          },
          {
            foreignKeyName: "picks_league_race_id_league_season_id_fkey";
            columns: ["league_race_id", "league_season_id"];
            isOneToOne: false;
            referencedRelation: "league_races";
            referencedColumns: ["id", "league_season_id"];
          },
          {
            foreignKeyName: "picks_league_race_id_league_season_id_fkey";
            columns: ["league_race_id", "league_season_id"];
            isOneToOne: false;
            referencedRelation: "league_schedule";
            referencedColumns: ["league_race_id", "league_season_id"];
          },
          {
            foreignKeyName: "picks_league_race_id_segment_id_fkey";
            columns: ["league_race_id", "segment_id"];
            isOneToOne: false;
            referencedRelation: "league_races";
            referencedColumns: ["id", "segment_id"];
          },
          {
            foreignKeyName: "picks_league_race_id_segment_id_fkey";
            columns: ["league_race_id", "segment_id"];
            isOneToOne: false;
            referencedRelation: "league_schedule";
            referencedColumns: ["league_race_id", "segment_id"];
          },
          {
            foreignKeyName: "picks_member_id_league_id_fkey";
            columns: ["member_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id", "league_id"];
          },
        ];
      };
      point_adjustments: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          league_id: string;
          league_race_id: string | null;
          league_season_id: string;
          member_id: string;
          points: number;
          reason: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          league_id: string;
          league_race_id?: string | null;
          league_season_id: string;
          member_id: string;
          points: number;
          reason: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          league_id?: string;
          league_race_id?: string | null;
          league_season_id?: string;
          member_id?: string;
          points?: number;
          reason?: string;
        };
        Relationships: [
          {
            foreignKeyName: "point_adjustments_league_race_id_league_season_id_fkey";
            columns: ["league_race_id", "league_season_id"];
            isOneToOne: false;
            referencedRelation: "league_races";
            referencedColumns: ["id", "league_season_id"];
          },
          {
            foreignKeyName: "point_adjustments_league_race_id_league_season_id_fkey";
            columns: ["league_race_id", "league_season_id"];
            isOneToOne: false;
            referencedRelation: "league_schedule";
            referencedColumns: ["league_race_id", "league_season_id"];
          },
          {
            foreignKeyName: "point_adjustments_league_season_id_league_id_fkey";
            columns: ["league_season_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_seasons";
            referencedColumns: ["id", "league_id"];
          },
          {
            foreignKeyName: "point_adjustments_member_id_league_id_fkey";
            columns: ["member_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id", "league_id"];
          },
        ];
      };
      profiles: {
        Row: {
          can_create_leagues: boolean;
          created_at: string;
          display_name: string;
          email_preferences: NonNullable<Json>;
          id: string;
          is_site_admin: boolean;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          can_create_leagues?: boolean;
          created_at?: string;
          display_name: string;
          email_preferences?: NonNullable<Json>;
          id: string;
          is_site_admin?: boolean;
          updated_at?: string;
        };
        Update: {
          can_create_leagues?: boolean;
          created_at?: string;
          display_name?: string;
          email_preferences?: NonNullable<Json>;
          id?: string;
          is_site_admin?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      race_entries: {
        Row: {
          car_number: string | null;
          driver_id: string;
          is_eligible: boolean;
          race_id: string;
          source: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          car_number?: string | null;
          driver_id: string;
          is_eligible?: boolean;
          race_id: string;
          source?: string;
          updated_at?: string;
        };
        Update: {
          car_number?: string | null;
          driver_id?: string;
          is_eligible?: boolean;
          race_id?: string;
          source?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "race_entries_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "race_entries_race_id_fkey";
            columns: ["race_id"];
            isOneToOne: false;
            referencedRelation: "races";
            referencedColumns: ["id"];
          },
        ];
      };
      race_provider_ids: {
        Row: {
          external_id: string;
          metadata: NonNullable<Json>;
          provider: string;
          race_id: string;
        };
        ComputedFields: never;
        Insert: {
          external_id: string;
          metadata?: NonNullable<Json>;
          provider: string;
          race_id: string;
        };
        Update: {
          external_id?: string;
          metadata?: NonNullable<Json>;
          provider?: string;
          race_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "race_provider_ids_race_id_fkey";
            columns: ["race_id"];
            isOneToOne: false;
            referencedRelation: "races";
            referencedColumns: ["id"];
          },
        ];
      };
      race_results: {
        Row: {
          car_number: string | null;
          did_race: boolean;
          driver_id: string;
          finish_position: number | null;
          race_id: string;
          source: string;
          status: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          car_number?: string | null;
          did_race?: boolean;
          driver_id: string;
          finish_position?: number | null;
          race_id: string;
          source?: string;
          status?: string | null;
          updated_at?: string;
        };
        Update: {
          car_number?: string | null;
          did_race?: boolean;
          driver_id?: string;
          finish_position?: number | null;
          race_id?: string;
          source?: string;
          status?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "race_results_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "race_results_race_id_fkey";
            columns: ["race_id"];
            isOneToOne: false;
            referencedRelation: "races";
            referencedColumns: ["id"];
          },
        ];
      };
      races: {
        Row: {
          created_at: string;
          id: string;
          is_playoff: boolean;
          kind: string;
          name: string;
          race_date: string;
          results_finalized_at: string | null;
          results_locked: boolean;
          results_version: number;
          round_number: number | null;
          schedule_locked: boolean;
          season_id: string;
          sequence: number;
          starts_at: string | null;
          status: string;
          track: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          is_playoff?: boolean;
          kind?: string;
          name: string;
          race_date: string;
          results_finalized_at?: string | null;
          results_locked?: boolean;
          results_version?: number;
          round_number?: number | null;
          schedule_locked?: boolean;
          season_id: string;
          sequence: number;
          starts_at?: string | null;
          status?: string;
          track?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_playoff?: boolean;
          kind?: string;
          name?: string;
          race_date?: string;
          results_finalized_at?: string | null;
          results_locked?: boolean;
          results_version?: number;
          round_number?: number | null;
          schedule_locked?: boolean;
          season_id?: string;
          sequence?: number;
          starts_at?: string | null;
          status?: string;
          track?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "races_season_id_fkey";
            columns: ["season_id"];
            isOneToOne: false;
            referencedRelation: "seasons";
            referencedColumns: ["id"];
          },
        ];
      };
      scores: {
        Row: {
          base_points: number;
          bonus_points: number;
          driver_id: string | null;
          finish_position: number | null;
          league_id: string;
          league_race_id: string;
          league_season_id: string;
          member_id: string;
          outcome: string;
          points: number | null;
          scored_at: string;
        };
        ComputedFields: never;
        Insert: {
          base_points?: number;
          bonus_points?: number;
          driver_id?: string | null;
          finish_position?: number | null;
          league_id: string;
          league_race_id: string;
          league_season_id: string;
          member_id: string;
          outcome: string;
          points?: never;
          scored_at?: string;
        };
        Update: {
          base_points?: number;
          bonus_points?: number;
          driver_id?: string | null;
          finish_position?: number | null;
          league_id?: string;
          league_race_id?: string;
          league_season_id?: string;
          member_id?: string;
          outcome?: string;
          points?: never;
          scored_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "scores_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "scores_league_race_id_league_id_fkey";
            columns: ["league_race_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_races";
            referencedColumns: ["id", "league_id"];
          },
          {
            foreignKeyName: "scores_league_race_id_league_id_fkey";
            columns: ["league_race_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_schedule";
            referencedColumns: ["league_race_id", "league_id"];
          },
          {
            foreignKeyName: "scores_league_race_id_league_season_id_fkey";
            columns: ["league_race_id", "league_season_id"];
            isOneToOne: false;
            referencedRelation: "league_races";
            referencedColumns: ["id", "league_season_id"];
          },
          {
            foreignKeyName: "scores_league_race_id_league_season_id_fkey";
            columns: ["league_race_id", "league_season_id"];
            isOneToOne: false;
            referencedRelation: "league_schedule";
            referencedColumns: ["league_race_id", "league_season_id"];
          },
          {
            foreignKeyName: "scores_member_id_league_id_fkey";
            columns: ["member_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["id", "league_id"];
          },
        ];
      };
      seasons: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          year: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          year: number;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          year?: number;
        };
        Relationships: [];
      };
      segments: {
        Row: {
          id: string;
          league_id: string;
          league_season_id: string;
          name: string;
          position: number;
          start_race_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          league_id: string;
          league_season_id: string;
          name: string;
          position: number;
          start_race_id?: string | null;
        };
        Update: {
          id?: string;
          league_id?: string;
          league_season_id?: string;
          name?: string;
          position?: number;
          start_race_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "segments_league_season_id_league_id_fkey";
            columns: ["league_season_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_seasons";
            referencedColumns: ["id", "league_id"];
          },
          {
            foreignKeyName: "segments_start_race_id_fkey";
            columns: ["start_race_id"];
            isOneToOne: false;
            referencedRelation: "races";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      job_health: {
        Row: {
          job_name: string;
          last_error: string | null;
          last_run_at: string;
          last_status: string;
        };
        ComputedFields: never;
        Relationships: [];
      };
      league_schedule: {
        Row: {
          draft_opens_at: string | null;
          is_enabled: boolean;
          kind: string;
          league_id: string;
          league_race_id: string;
          league_season_id: string;
          locked_at: string | null;
          locks_at: string | null;
          locks_at_override: string | null;
          opened_at: string | null;
          order_is_manual: boolean;
          race_date: string;
          race_id: string;
          race_name: string;
          race_status: string;
          results_finalized_at: string | null;
          round_number: number | null;
          scored_at: string | null;
          segment_id: string;
          segment_name: string;
          sequence: number;
          starts_at: string | null;
          status: string;
          track: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "league_races_league_season_id_league_id_fkey";
            columns: ["league_season_id", "league_id"];
            isOneToOne: false;
            referencedRelation: "league_seasons";
            referencedColumns: ["id", "league_id"];
          },
          {
            foreignKeyName: "league_races_segment_id_league_season_id_fkey";
            columns: ["segment_id", "league_season_id"];
            isOneToOne: false;
            referencedRelation: "segments";
            referencedColumns: ["id", "league_season_id"];
          },
        ];
      };
      standings: {
        Row: {
          adjustment_points: number;
          display_name: string;
          league_id: string | null;
          league_season_id: string | null;
          member_id: string | null;
          rank: number | null;
          score_points: number;
          total_points: number;
        };
        ComputedFields: never;
        Relationships: [];
      };
    };
    Functions: {
      accept_invite: {
        Args: { p_display_name?: string; p_token: string };
        Returns: {
          display_name: string;
          id: string;
          joined_at: string;
          league_id: string;
          removed_at: string | null;
          role: string;
          status: string;
          user_id: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "members";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      add_placeholder_member: {
        Args: { p_display_name: string; p_league_id: string };
        Returns: {
          display_name: string;
          id: string;
          joined_at: string;
          league_id: string;
          removed_at: string | null;
          role: string;
          status: string;
          user_id: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "members";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      add_point_adjustment: {
        Args: {
          p_league_race_id?: string;
          p_league_season_id: string;
          p_member_id: string;
          p_points: number;
          p_reason: string;
        };
        Returns: {
          created_at: string;
          created_by: string | null;
          id: string;
          league_id: string;
          league_race_id: string | null;
          league_season_id: string;
          member_id: string;
          points: number;
          reason: string;
        };
        SetofOptions: {
          from: "*";
          to: "point_adjustments";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      admin_list_league_seasons: {
        Args: Record<PropertyKey, never>;
        Returns: {
          league_id: string;
          league_name: string;
          league_season_id: string;
          season_id: string;
          status: string;
          year: number;
        }[];
      };
      admin_list_leagues: {
        Args: Record<PropertyKey, never>;
        Returns: {
          created_at: string;
          created_by: string;
          id: string;
          member_count: number;
          name: string;
        }[];
      };
      admin_list_users: {
        Args: Record<PropertyKey, never>;
        Returns: {
          can_create_leagues: boolean;
          created_at: string;
          display_name: string;
          email: string;
          id: string;
          is_site_admin: boolean;
        }[];
      };
      admin_reorder_races: {
        Args: { p_race_ids: string[]; p_season_id: string };
        Returns: {
          created_at: string;
          id: string;
          is_playoff: boolean;
          kind: string;
          name: string;
          race_date: string;
          results_finalized_at: string | null;
          results_locked: boolean;
          results_version: number;
          round_number: number | null;
          schedule_locked: boolean;
          season_id: string;
          sequence: number;
          starts_at: string | null;
          status: string;
          track: string | null;
          updated_at: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "races";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      admin_set_can_create_leagues: {
        Args: { p_allowed: boolean; p_user_id: string };
        Returns: {
          can_create_leagues: boolean;
          created_at: string;
          display_name: string;
          email_preferences: NonNullable<Json>;
          id: string;
          is_site_admin: boolean;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "profiles";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      admin_set_league_season_status: {
        Args: { p_league_season_id: string; p_status: string };
        Returns: {
          created_at: string;
          extra_rules: NonNullable<Json>;
          id: string;
          league_id: string;
          return_driver_if_not_raced: boolean;
          season_id: string;
          status: string;
          turn_limit_minutes: number;
          updated_at: string;
          winner_bonus: number;
        };
        SetofOptions: {
          from: "*";
          to: "league_seasons";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      admin_set_race_entry: {
        Args: { p_driver_id: string; p_is_eligible: boolean; p_race_id: string };
        Returns: {
          car_number: string | null;
          driver_id: string;
          is_eligible: boolean;
          race_id: string;
          source: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "race_entries";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      admin_set_race_results: { Args: { p_race_id: string; p_results: Json }; Returns: Json };
      admin_unlock_race_results: {
        Args: { p_race_id: string };
        Returns: {
          created_at: string;
          id: string;
          is_playoff: boolean;
          kind: string;
          name: string;
          race_date: string;
          results_finalized_at: string | null;
          results_locked: boolean;
          results_version: number;
          round_number: number | null;
          schedule_locked: boolean;
          season_id: string;
          sequence: number;
          starts_at: string | null;
          status: string;
          track: string | null;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "races";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      admin_upsert_driver: {
        Args: {
          p_car_number?: string;
          p_driver_id?: string;
          p_full_name: string;
          p_is_active?: boolean;
          p_short_name?: string;
          p_team?: string;
        };
        Returns: {
          car_number: string | null;
          created_at: string;
          full_name: string;
          id: string;
          is_active: boolean;
          roster_locked: boolean;
          short_name: string | null;
          team: string | null;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "drivers";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      admin_upsert_race: {
        Args: {
          p_is_playoff?: boolean;
          p_kind?: string;
          p_name: string;
          p_race_date: string;
          p_race_id?: string;
          p_round_number?: number;
          p_schedule_locked?: boolean;
          p_season_id: string;
          p_sequence: number;
          p_starts_at?: string;
          p_status?: string;
          p_track?: string;
        };
        Returns: {
          created_at: string;
          id: string;
          is_playoff: boolean;
          kind: string;
          name: string;
          race_date: string;
          results_finalized_at: string | null;
          results_locked: boolean;
          results_version: number;
          round_number: number | null;
          schedule_locked: boolean;
          season_id: string;
          sequence: number;
          starts_at: string | null;
          status: string;
          track: string | null;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "races";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      admin_upsert_season: {
        Args: { p_name?: string; p_year: number };
        Returns: {
          created_at: string;
          id: string;
          name: string;
          year: number;
        };
        SetofOptions: {
          from: "*";
          to: "seasons";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      claim_notifications: {
        Args: { p_limit?: number };
        Returns: {
          attempts: number;
          display_name: string;
          email: string;
          id: string;
          kind: string;
          payload: Json;
        }[];
      };
      commissioner_set_pick: {
        Args: { p_driver_id?: string; p_league_race_id: string; p_member_id: string };
        Returns: {
          driver_id: string;
          driver_returned: boolean;
          driver_returned_reason: string | null;
          id: string;
          league_id: string;
          league_race_id: string;
          league_season_id: string;
          member_id: string;
          picked_at: string;
          picked_by: string | null;
          segment_id: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "picks";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_invite: {
        Args: {
          p_claim_member_id?: string;
          p_email?: string;
          p_expires_in_hours?: number;
          p_league_id: string;
          p_max_uses?: number;
          p_role?: string;
        };
        Returns: {
          expires_at: string;
          invite_id: string;
          token: string;
        }[];
      };
      create_league: {
        Args: { p_display_name?: string; p_name: string; p_season_id?: string };
        Returns: {
          archived_at: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          name: string;
        };
        SetofOptions: {
          from: "*";
          to: "leagues";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_league_season: {
        Args: { p_league_id: string; p_season_id: string };
        Returns: {
          created_at: string;
          extra_rules: NonNullable<Json>;
          id: string;
          league_id: string;
          return_driver_if_not_raced: boolean;
          season_id: string;
          status: string;
          turn_limit_minutes: number;
          updated_at: string;
          winner_bonus: number;
        };
        SetofOptions: {
          from: "*";
          to: "league_seasons";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      engine_set_clock: { Args: { p_now: string }; Returns: string };
      engine_tick: { Args: { p_now?: string }; Returns: Json };
      finish_job_run: {
        Args: { p_details?: Json; p_error?: string; p_id: number };
        Returns: undefined;
      };
      finish_notification: { Args: { p_error?: string; p_id: string }; Returns: undefined };
      get_available_drivers: {
        Args: { p_league_race_id: string; p_member_id?: string };
        Returns: {
          car_number: string | null;
          created_at: string;
          full_name: string;
          id: string;
          is_active: boolean;
          roster_locked: boolean;
          short_name: string | null;
          team: string | null;
          updated_at: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "drivers";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      get_game_time: { Args: Record<PropertyKey, never>; Returns: string };
      get_invite: {
        Args: { p_token: string };
        Returns: {
          already_member: boolean;
          claim_display_name: string;
          league_id: string;
          league_name: string;
          role: string;
        }[];
      };
      get_pick_order: { Args: { p_league_race_id: string }; Returns: string[] };
      open_draft: {
        Args: { p_league_race_id: string };
        Returns: {
          draft_opens_at: string | null;
          id: string;
          is_enabled: boolean;
          league_id: string;
          league_season_id: string;
          locked_at: string | null;
          locks_at_override: string | null;
          opened_at: string | null;
          order_is_manual: boolean;
          race_id: string;
          scored_at: string | null;
          scored_results_version: number | null;
          season_id: string;
          segment_id: string;
          status: string;
        };
        SetofOptions: {
          from: "*";
          to: "league_races";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      races_awaiting_results: {
        Args: { p_mode?: string };
        Returns: {
          kind: string;
          name: string;
          provider_ids: Json;
          race_date: string;
          race_id: string;
          starts_at: string;
          year: number;
        }[];
      };
      randomize_initial_pick_order: { Args: { p_league_season_id: string }; Returns: string[] };
      record_race_results: {
        Args: { p_now?: string; p_race_id: string; p_results: Json; p_source?: string };
        Returns: Json;
      };
      remove_member: { Args: { p_member_id: string }; Returns: undefined };
      remove_point_adjustment: { Args: { p_adjustment_id: string }; Returns: undefined };
      rename_league: {
        Args: { p_league_id: string; p_name: string };
        Returns: {
          archived_at: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          name: string;
        };
        SetofOptions: {
          from: "*";
          to: "leagues";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      rename_member: {
        Args: { p_display_name: string; p_member_id: string };
        Returns: {
          display_name: string;
          id: string;
          joined_at: string;
          league_id: string;
          removed_at: string | null;
          role: string;
          status: string;
          user_id: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "members";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      rescore_league_race: { Args: { p_league_race_id: string }; Returns: undefined };
      reset_league_race: {
        Args: { p_league_race_id: string };
        Returns: {
          draft_opens_at: string | null;
          id: string;
          is_enabled: boolean;
          league_id: string;
          league_season_id: string;
          locked_at: string | null;
          locks_at_override: string | null;
          opened_at: string | null;
          order_is_manual: boolean;
          race_id: string;
          scored_at: string | null;
          scored_results_version: number | null;
          season_id: string;
          segment_id: string;
          status: string;
        };
        SetofOptions: {
          from: "*";
          to: "league_races";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      revoke_invite: { Args: { p_invite_id: string }; Returns: undefined };
      score_league_race: {
        Args: { p_league_race_id: string; p_now?: string; p_open_next?: boolean };
        Returns: undefined;
      };
      score_race: { Args: { p_now?: string; p_race_id: string }; Returns: Json };
      set_draft_timing: {
        Args: { p_draft_opens_at?: string; p_league_race_id: string; p_locks_at_override?: string };
        Returns: {
          draft_opens_at: string | null;
          id: string;
          is_enabled: boolean;
          league_id: string;
          league_season_id: string;
          locked_at: string | null;
          locks_at_override: string | null;
          opened_at: string | null;
          order_is_manual: boolean;
          race_id: string;
          scored_at: string | null;
          scored_results_version: number | null;
          season_id: string;
          segment_id: string;
          status: string;
        };
        SetofOptions: {
          from: "*";
          to: "league_races";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      set_driver_returned: {
        Args: { p_pick_id: string; p_reason?: string; p_returned: boolean };
        Returns: {
          driver_id: string;
          driver_returned: boolean;
          driver_returned_reason: string | null;
          id: string;
          league_id: string;
          league_race_id: string;
          league_season_id: string;
          member_id: string;
          picked_at: string;
          picked_by: string | null;
          segment_id: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "picks";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      set_email_preferences: {
        Args: {
          p_lock_reminder: boolean;
          p_results: boolean;
          p_skipped: boolean;
          p_turn_expiring: boolean;
        };
        Returns: {
          lock_reminder: boolean;
          results: boolean;
          skipped: boolean;
          turn_expiring: boolean;
          user_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "email_preferences";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      set_initial_pick_order: {
        Args: { p_league_season_id: string; p_member_ids: string[] };
        Returns: undefined;
      };
      set_league_race_enabled: {
        Args: { p_enabled: boolean; p_league_race_id: string };
        Returns: {
          draft_opens_at: string | null;
          id: string;
          is_enabled: boolean;
          league_id: string;
          league_season_id: string;
          locked_at: string | null;
          locks_at_override: string | null;
          opened_at: string | null;
          order_is_manual: boolean;
          race_id: string;
          scored_at: string | null;
          scored_results_version: number | null;
          season_id: string;
          segment_id: string;
          status: string;
        };
        SetofOptions: {
          from: "*";
          to: "league_races";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      set_member_role: {
        Args: { p_member_id: string; p_role: string };
        Returns: {
          display_name: string;
          id: string;
          joined_at: string;
          league_id: string;
          removed_at: string | null;
          role: string;
          status: string;
          user_id: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "members";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      set_pick_order: {
        Args: { p_league_race_id: string; p_member_ids: string[] };
        Returns: undefined;
      };
      set_season_member: {
        Args: { p_league_season_id: string; p_member_id: string; p_playing: boolean };
        Returns: undefined;
      };
      set_segments: {
        Args: { p_league_season_id: string; p_segments: Json };
        Returns: {
          id: string;
          league_id: string;
          league_season_id: string;
          name: string;
          position: number;
          start_race_id: string | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "segments";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      start_job_run: { Args: { p_details?: Json; p_job_name: string }; Returns: number };
      submit_pick: {
        Args: { p_driver_id: string; p_league_race_id: string };
        Returns: {
          driver_id: string;
          driver_returned: boolean;
          driver_returned_reason: string | null;
          id: string;
          league_id: string;
          league_race_id: string;
          league_season_id: string;
          member_id: string;
          picked_at: string;
          picked_by: string | null;
          segment_id: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "picks";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      sync_league_races: { Args: { p_season_id: string }; Returns: number };
      sync_race_status: {
        Args: { p_race_id: string; p_starts_at: string; p_status: string };
        Returns: undefined;
      };
      sync_results: {
        Args: { p_external_id: string; p_provider: string; p_race_id: string; p_results: Json };
        Returns: Json;
      };
      sync_roster: { Args: { p_drivers: Json; p_provider: string; p_year: number }; Returns: Json };
      sync_schedule: { Args: { p_provider: string; p_races: Json; p_year: number }; Returns: Json };
      update_league_rules: {
        Args: {
          p_extra_rules?: Json;
          p_league_season_id: string;
          p_return_driver_if_not_raced?: boolean;
          p_turn_limit_minutes?: number;
          p_winner_bonus?: number;
        };
        Returns: {
          created_at: string;
          extra_rules: NonNullable<Json>;
          id: string;
          league_id: string;
          return_driver_if_not_raced: boolean;
          season_id: string;
          status: string;
          turn_limit_minutes: number;
          updated_at: string;
          winner_bonus: number;
        };
        SetofOptions: {
          from: "*";
          to: "league_seasons";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      update_profile: {
        Args: { p_display_name?: string; p_email_preferences?: Json };
        Returns: {
          can_create_leagues: boolean;
          created_at: string;
          display_name: string;
          email_preferences: NonNullable<Json>;
          id: string;
          is_site_admin: boolean;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "profiles";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
