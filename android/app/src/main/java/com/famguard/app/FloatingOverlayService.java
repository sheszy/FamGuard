package com.famguard.app;

import android.animation.ValueAnimator;
import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.OvershootInterpolator;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.GridLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;
import android.widget.ArrayAdapter;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

public class FloatingOverlayService extends Service {
    static final String PREFS = "famguard_floating_launcher";
    static final String PREF_ENABLED = "enabled";
    static final String PREF_MODE = "mode";
    static final String PREF_PENDING_FEATURE = "pending_feature";
    static final String PREF_OVERLAY_STATE = "overlay_state";
    static final String ACTION_UPDATE_MODE = "com.famguard.app.UPDATE_FLOATING_MODE";
    static final String ACTION_UPDATE_STATE = "com.famguard.app.UPDATE_FLOATING_STATE";
    private static final String CHANNEL_ID = "famguard_floating_launcher";
    private static final int NOTIFICATION_ID = 6104;
    private static final int COLOR_DARK = Color.rgb(136, 19, 55);
    private static final int COLOR_ACCENT = Color.rgb(190, 18, 60);
    private static final int COLOR_SURFACE = Color.rgb(255, 245, 247);
    private static final int COLOR_BORDER = Color.rgb(254, 205, 211);
    private static final int COLOR_WHITE = Color.WHITE;
    private static final String[][] FEATURES = {
        {"Home", "home"},
        {"Locations", "location"},
        {"Calendar", "calendar"},
        {"Fam-Dash", "famdash"},
        {"Community", "community"},
        {"Settings", "settings"},
        {"SOS", "sos"},
        {"Add event", "add-event"},
        {"Tasks", "tasks"}
    };
    private final ExecutorService overlayRequests = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private WindowManager windowManager;
    private WindowManager.LayoutParams layoutParams;
    private WindowManager.LayoutParams miniLayoutParams;
    private LinearLayout launcher;
    private LinearLayout actionsPanel;
    private FrameLayout bubbleBadge;
    private ImageView bubble;
    private View miniWindow;
    private boolean expanded;
    private boolean snappedLeft;
    private String mode = "drawer";
    private String activeFeature;
    private ValueAnimator edgeAnimator;

    @Override
    public void onCreate() {
        super.onCreate();
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        createNotificationChannel();
        startForeground(NOTIFICATION_ID, buildNotification());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(PREF_ENABLED, false).apply();
            stopSelf();
            return START_NOT_STICKY;
        }
        mode = getSharedPreferences(PREFS, MODE_PRIVATE).getString(PREF_MODE, "drawer");
        if (launcher == null) {
            showLauncher();
        } else if (ACTION_UPDATE_MODE.equals(intent == null ? null : intent.getAction())) {
            mode = getSharedPreferences(PREFS, MODE_PRIVATE).getString(PREF_MODE, "drawer");
            setExpanded(false);
            buildActionsPanel();
            updateLauncherSize();
        } else if (ACTION_UPDATE_STATE.equals(intent == null ? null : intent.getAction())) {
            if (activeFeature != null) showFeatureWindow(activeFeature);
        }
        return START_STICKY;
    }

    private void showLauncher() {
        launcher = new LinearLayout(this);
        launcher.setOrientation(LinearLayout.HORIZONTAL);
        launcher.setGravity(Gravity.CENTER_VERTICAL);
        launcher.setPadding(dp(3), dp(3), dp(3), dp(3));

        bubbleBadge = new FrameLayout(this);
        GradientDrawable badgeBackground = rounded(COLOR_ACCENT, dp(40));
        badgeBackground.setStroke(dp(2), COLOR_DARK);
        bubbleBadge.setBackground(badgeBackground);
        bubbleBadge.setElevation(dp(8));
        bubbleBadge.setClipToOutline(true);
        bubble = new ImageView(this);
        bubble.setImageResource(R.mipmap.ic_launcher_round);
        bubble.setScaleType(ImageView.ScaleType.CENTER_CROP);
        bubble.setBackground(circle(COLOR_WHITE));
        bubble.setClipToOutline(true);
        FrameLayout.LayoutParams imageParams = new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER);
        bubbleBadge.addView(bubble, imageParams);
        launcher.addView(bubbleBadge, new LinearLayout.LayoutParams(dp(56), dp(56)));

        actionsPanel = new LinearLayout(this);
        actionsPanel.setOrientation(LinearLayout.VERTICAL);
        actionsPanel.setVisibility(View.GONE);
        launcher.addView(actionsPanel, new LinearLayout.LayoutParams(dp(220), -2));
        buildActionsPanel();

        layoutParams = new WindowManager.LayoutParams(
            dp(62),
            dp(62),
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        );
        layoutParams.gravity = Gravity.TOP | Gravity.LEFT;
        layoutParams.x = displayWidth() - dp(62);
        layoutParams.y = dp(180);
        snappedLeft = false;
        bubbleBadge.setOnTouchListener(createDragListener());
        launcher.setOnTouchListener((view, event) -> {
            if (event.getAction() == MotionEvent.ACTION_OUTSIDE && expanded) {
                setExpanded(false);
                return true;
            }
            return false;
        });
        windowManager.addView(launcher, layoutParams);
    }

    private void buildActionsPanel() {
        actionsPanel.removeAllViews();
        actionsPanel.setPadding(dp(9), dp(9), dp(9), dp(9));
        actionsPanel.setBackground(rounded(COLOR_SURFACE, dp(24), COLOR_BORDER, dp(1)));
        actionsPanel.setElevation(dp(12));
        if ("grid".equals(mode)) {
            LinearLayout rows = new LinearLayout(this);
            rows.setOrientation(LinearLayout.VERTICAL);
            for (int start = 0; start < FEATURES.length; start += 3) {
                LinearLayout row = new LinearLayout(this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                for (int index = start; index < Math.min(start + 3, FEATURES.length); index++) {
                    View button = actionButton(FEATURES[index], true);
                    LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, dp(68), 1f);
                    params.setMargins(dp(2), dp(2), dp(2), dp(2));
                    row.addView(button, params);
                }
                rows.addView(row);
            }
            actionsPanel.addView(rows);
        } else {
            ScrollView scroll = new ScrollView(this);
            LinearLayout list = new LinearLayout(this);
            list.setOrientation(LinearLayout.VERTICAL);
            for (String[] feature : FEATURES) {
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, dp(42));
                params.setMargins(0, 0, 0, dp(4));
                list.addView(actionButton(feature, false), params);
            }
            scroll.addView(list);
            int maxHeight = Math.min(dp(420), (int) (displayHeight() * 0.68f));
            actionsPanel.addView(scroll, new LinearLayout.LayoutParams(dp(204), maxHeight));
        }
    }

    private View actionButton(String[] feature, boolean grid) {
        LinearLayout button = new LinearLayout(this);
        button.setOrientation(grid ? LinearLayout.VERTICAL : LinearLayout.HORIZONTAL);
        button.setGravity(grid ? Gravity.CENTER : Gravity.CENTER_VERTICAL);
        button.setPadding(dp(grid ? 4 : 9), dp(2), dp(4), dp(2));
        button.setBackground(rounded(COLOR_WHITE, dp(15), COLOR_BORDER, dp(1)));
        button.setClickable(true);
        button.setFocusable(true);
        button.setContentDescription(feature[0]);
        FeatureIconView icon = new FeatureIconView(this, feature[1]);
        LinearLayout.LayoutParams iconParams = new LinearLayout.LayoutParams(dp(22), dp(22));
        if (!grid) iconParams.rightMargin = dp(8);
        button.addView(icon, iconParams);
        TextView label = new TextView(this);
        label.setText(feature[0]);
        label.setTextSize(grid ? 9 : 12);
        label.setTextColor(COLOR_DARK);
        label.setGravity(Gravity.CENTER);
        button.addView(label);
        button.setOnClickListener(view -> showFeatureWindow(feature[1]));
        return button;
    }

    private View.OnTouchListener createDragListener() {
        return new View.OnTouchListener() {
            private float downX;
            private float downY;
            private int startX;
            private int startY;
            private boolean moved;
            private final int touchSlop = ViewConfiguration.get(FloatingOverlayService.this).getScaledTouchSlop();

            @Override
            public boolean onTouch(View view, MotionEvent event) {
                if (event.getAction() == MotionEvent.ACTION_DOWN) {
                    downX = event.getRawX();
                    downY = event.getRawY();
                    startX = layoutParams.x;
                    startY = layoutParams.y;
                    moved = false;
                    return true;
                }
                if (event.getAction() == MotionEvent.ACTION_MOVE) {
                    int dx = (int) (event.getRawX() - downX);
                    int dy = (int) (event.getRawY() - downY);
                    if (!moved && Math.hypot(dx, dy) <= touchSlop) return true;
                    if (!moved) {
                        moved = true;
                        if (expanded) setExpanded(false);
                    }
                    layoutParams.x = Math.max(0, Math.min(displayWidth() - dp(62), startX + dx));
                    layoutParams.y = Math.max(dp(8), Math.min(displayHeight() - dp(70), startY + dy));
                    windowManager.updateViewLayout(launcher, layoutParams);
                    return true;
                }
                if (event.getAction() == MotionEvent.ACTION_UP) {
                    if (moved) {
                        snappedLeft = layoutParams.x + dp(31) < displayWidth() / 2;
                        animateToEdge(snappedLeft ? 0 : displayWidth() - dp(62));
                    } else {
                        setExpanded(!expanded);
                    }
                    return true;
                }
                if (event.getAction() == MotionEvent.ACTION_CANCEL) {
                    moved = false;
                    return true;
                }
                return true;
            }
        };
    }

    private void animateToEdge(int targetX) {
        if (layoutParams == null || launcher == null) return;
        if (edgeAnimator != null) edgeAnimator.cancel();
        edgeAnimator = ValueAnimator.ofInt(layoutParams.x, targetX);
        edgeAnimator.setDuration(240);
        edgeAnimator.setInterpolator(new DecelerateInterpolator());
        edgeAnimator.addUpdateListener(value -> {
            if (launcher == null || layoutParams == null) return;
            layoutParams.x = (int) value.getAnimatedValue();
            windowManager.updateViewLayout(launcher, layoutParams);
        });
        edgeAnimator.start();
    }

    private void setExpanded(boolean open) {
        if (launcher == null || layoutParams == null || expanded == open) return;
        actionsPanel.animate().cancel();
        expanded = open;
        if (open) {
            arrangeChildren();
            actionsPanel.setAlpha(0f);
            actionsPanel.setScaleX(0.9f);
            actionsPanel.setScaleY(0.9f);
            actionsPanel.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            actionsPanel.setVisibility(View.VISIBLE);
            updateLauncherBounds();
            actionsPanel.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(240)
                .setInterpolator(new OvershootInterpolator(0.7f))
                .withEndAction(() -> actionsPanel.setLayerType(View.LAYER_TYPE_NONE, null))
                .start();
        } else {
            actionsPanel.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            actionsPanel.animate()
                .alpha(0f)
                .scaleX(0.92f)
                .scaleY(0.92f)
                .setDuration(180)
                .setInterpolator(new DecelerateInterpolator())
                .withEndAction(() -> {
                    if (!expanded) {
                        actionsPanel.setVisibility(View.GONE);
                        updateLauncherBounds();
                    }
                    actionsPanel.setLayerType(View.LAYER_TYPE_NONE, null);
                })
                .start();
        }
    }

    private void arrangeChildren() {
        launcher.removeAllViews();
        if (snappedLeft) {
            launcher.addView(bubbleBadge, new LinearLayout.LayoutParams(dp(56), dp(56)));
            launcher.addView(actionsPanel, new LinearLayout.LayoutParams(dp(220), -2));
        } else {
            launcher.addView(actionsPanel, new LinearLayout.LayoutParams(dp(220), -2));
            launcher.addView(bubbleBadge, new LinearLayout.LayoutParams(dp(56), dp(56)));
        }
    }

    private void updateLauncherBounds() {
        if (layoutParams == null || launcher == null) return;
        layoutParams.width = expanded ? dp(282) : dp(62);
        layoutParams.height = WindowManager.LayoutParams.WRAP_CONTENT;
        layoutParams.x = expanded && !snappedLeft ? displayWidth() - dp(282) : snappedLeft ? 0 : displayWidth() - dp(62);
        windowManager.updateViewLayout(launcher, layoutParams);
        launcher.post(() -> {
            if (launcher == null || layoutParams == null) return;
            int height = launcher.getHeight();
            layoutParams.y = Math.max(dp(8), Math.min(layoutParams.y, displayHeight() - height - dp(8)));
            windowManager.updateViewLayout(launcher, layoutParams);
        });
    }

    private void updateLauncherSize() {
        if (layoutParams == null || launcher == null) return;
        if (expanded) arrangeChildren();
        updateLauncherBounds();
    }

    private void showFeatureWindow(String feature) {
        setExpanded(false);
        dismissMiniWindow(false);
        activeFeature = feature;
        String title = featureLabel(feature);
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(16), dp(14), dp(16), dp(16));
        card.setBackground(rounded(COLOR_SURFACE, dp(24), COLOR_BORDER, dp(1)));
        card.setElevation(dp(18));

        LinearLayout heading = new LinearLayout(this);
        heading.setGravity(Gravity.CENTER_VERTICAL);
        heading.setOrientation(LinearLayout.HORIZONTAL);
        FeatureIconView mark = new FeatureIconView(this, feature);
        heading.addView(mark, new LinearLayout.LayoutParams(dp(30), dp(30)));
        TextView headingText = new TextView(this);
        headingText.setText(title);
        headingText.setTextColor(COLOR_DARK);
        headingText.setTextSize(17);
        headingText.setTypeface(null, android.graphics.Typeface.BOLD);
        LinearLayout.LayoutParams headingTextParams = new LinearLayout.LayoutParams(0, -2, 1f);
        headingTextParams.leftMargin = dp(10);
        heading.addView(headingText, headingTextParams);
        FrameLayout close = new FrameLayout(this);
        close.setContentDescription("Close mini app");
        close.setBackground(rounded(COLOR_WHITE, dp(20), COLOR_BORDER, dp(1)));
        close.addView(new FeatureIconView(this, "close"),
            new FrameLayout.LayoutParams(dp(20), dp(20), Gravity.CENTER));
        heading.addView(close, new LinearLayout.LayoutParams(dp(40), dp(40)));
        card.addView(heading);

        View divider = new View(this);
        divider.setBackgroundColor(COLOR_BORDER);
        LinearLayout.LayoutParams dividerParams = new LinearLayout.LayoutParams(-1, dp(1));
        dividerParams.topMargin = dp(10);
        dividerParams.bottomMargin = dp(10);
        card.addView(divider, dividerParams);

        ScrollView scroll = new ScrollView(this);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        populateMiniContent(feature, content);
        scroll.addView(content);
        int maxHeight = Math.min(dp(420), (int) (displayHeight() * 0.62f));
        card.addView(scroll, new LinearLayout.LayoutParams(-1, maxHeight));

        miniWindow = card;
        miniLayoutParams = new WindowManager.LayoutParams(
            Math.min(dp(360), displayWidth() - dp(28)),
            WindowManager.LayoutParams.WRAP_CONTENT,
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        );
        miniLayoutParams.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        miniLayoutParams.y = dp(8);
        miniLayoutParams.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE;
        close.setOnClickListener(view -> dismissMiniWindow(true));
        card.setOnTouchListener((view, event) -> {
            if (event.getAction() == MotionEvent.ACTION_OUTSIDE) {
                dismissMiniWindow(true);
                return true;
            }
            return false;
        });
        View opening = miniWindow;
        opening.setAlpha(0f);
        opening.setScaleX(0.94f);
        opening.setScaleY(0.94f);
        opening.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        windowManager.addView(opening, miniLayoutParams);
        opening.post(() -> {
            if (miniWindow != opening || miniLayoutParams == null) return;
            miniLayoutParams.y = Math.max(dp(8), (displayHeight() - card.getHeight()) / 2);
            windowManager.updateViewLayout(opening, miniLayoutParams);
        });
        opening.animate()
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(230)
            .setInterpolator(new DecelerateInterpolator())
            .withEndAction(() -> opening.setLayerType(View.LAYER_TYPE_NONE, null))
            .start();
    }

    private void populateMiniContent(String feature, LinearLayout content) {
        switch (feature) {
            case "home":
                addHomeSummary(content);
                addTasks(content);
                return;
            case "location":
                addLocations(content);
                return;
            case "calendar":
            case "add-event":
                addCalendar(content, feature.equals("add-event"));
                return;
            case "famdash":
                addFamilyDashboard(content);
                return;
            case "community":
                addCommunity(content);
                return;
            case "settings":
            case "tasks":
                if ("tasks".equals(feature)) addTasks(content);
                else addSettings(content);
                return;
            case "sos":
                addSos(content);
                return;
            default:
                addSummary(content, "This FamGuard feature is not available in the floating window.");
        }
    }

    private void addSummary(LinearLayout content, String text) {
        TextView summary = new TextView(this);
        summary.setText(text);
        summary.setTextColor(COLOR_DARK);
        summary.setTextSize(14);
        summary.setPadding(0, dp(4), 0, dp(12));
        content.addView(summary);
    }

    private JSONObject readOverlayState() {
        try {
            return new JSONObject(getSharedPreferences(PREFS, MODE_PRIVATE).getString(PREF_OVERLAY_STATE, "{}"));
        } catch (JSONException error) {
            return new JSONObject();
        }
    }

    private void saveOverlayState(JSONObject state) {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(PREF_OVERLAY_STATE, state.toString()).apply();
    }

    private JSONArray stateArray(JSONObject state, String key) {
        JSONArray values = state.optJSONArray(key);
        return values == null ? new JSONArray() : values;
    }

    private boolean hasOverlaySession(JSONObject state) {
        return !state.optString("userId").isEmpty()
            && !state.optString("accessToken").isEmpty()
            && !state.optString("apiUrl").isEmpty()
            && !state.optString("anonKey").isEmpty();
    }

    private void addHomeSummary(LinearLayout content) {
        JSONObject state = readOverlayState();
        JSONObject profile = state.optJSONObject("profile");
        addSummary(content, profile == null
            ? "Sign in to sync your family checklist and dates."
            : "Welcome, " + profile.optString("displayName", "FamGuard member") + " · your family tasks and dates are available below.");
        addUpcomingEvents(content, state);
    }

    private void addTasks(LinearLayout content) {
        JSONObject state = readOverlayState();
        JSONArray tasks = stateArray(state, "tasks");
        String featureToRefresh = activeFeature;
        if (!hasOverlaySession(state)) {
            addSummary(content, "Sign in to FamGuard once to load and update your synced task list here.");
            return;
        }
        addSummary(content, "Your daily checklist · " + tasks.length() + " task" + (tasks.length() == 1 ? "" : "s"));
        TextView status = addStatus(content);
        for (int index = 0; index < tasks.length(); index++) {
            JSONObject task = tasks.optJSONObject(index);
            if (task == null) continue;
            CheckBox checkBox = new CheckBox(this);
            checkBox.setText(task.optString("title", "Task"));
            checkBox.setTextColor(COLOR_DARK);
            checkBox.setTextSize(13);
            checkBox.setChecked(task.optBoolean("is_complete"));
            content.addView(checkBox);
            String taskId = task.optString("id");
            checkBox.setOnCheckedChangeListener((button, checked) -> {
                checkBox.setEnabled(false);
                JSONObject patch = new JSONObject();
                try {
                    patch.put("is_complete", checked);
                } catch (JSONException error) {
                    status.setText("Could not update this task.");
                    checkBox.setEnabled(true);
                    return;
                }
                submitRest(status, "Task updated.", () -> requestSupabase("PATCH",
                    "tasks?id=eq." + Uri.encode(taskId) + "&user_id=eq." + Uri.encode(state.optString("userId")),
                    patch), () -> {
                    checkBox.setEnabled(true);
                    try {
                        task.put("is_complete", checked);
                    } catch (JSONException error) {
                        status.setText("Task updated, but the floating checklist could not refresh.");
                    }
                    saveOverlayState(state);
                }, () -> {
                    checkBox.setChecked(!checked);
                    checkBox.setEnabled(true);
                });
            });
        }
        EditText input = addField(content, "Quick add", "Add a task for today", false);
        addMiniButton(content, "+ Add task", () -> {
            String title = input.getText().toString().trim();
            if (title.isEmpty()) {
                status.setText("Enter a task first.");
                return;
            }
            JSONObject row = new JSONObject();
            try {
                row.put("id", UUID.randomUUID().toString());
                row.put("user_id", state.optString("userId"));
                row.put("title", title);
                row.put("is_complete", false);
                row.put("scheduled_for", JSONObject.NULL);
            } catch (JSONException error) {
                status.setText("The task could not be prepared.");
                return;
            }
            submitRest(status, "Task added.", () -> requestSupabase("POST", "tasks", row), () -> {
                tasks.put(row);
                saveOverlayState(state);
                refreshIfFeatureOpen(featureToRefresh);
            }, null);
        });
    }

    private void addUpcomingEvents(LinearLayout content, JSONObject state) {
        JSONArray events = stateArray(state, "calendarEvents");
        addSummary(content, "Upcoming family dates");
        if (events.length() == 0) {
            addSummary(content, "No family dates have been added yet.");
            return;
        }
        for (int index = 0; index < Math.min(events.length(), 5); index++) {
            JSONObject event = events.optJSONObject(index);
            if (event == null) continue;
            addSummary(content, event.optString("event_date") + " · " + event.optString("title"));
        }
    }

    private void addCalendar(LinearLayout content, boolean quickAdd) {
        JSONObject state = readOverlayState();
        String featureToRefresh = activeFeature;
        if (!hasOverlaySession(state)) {
            addSummary(content, "Sign in to FamGuard once to load and add family dates here.");
            return;
        }
        addMiniMonthView(content, state);
        addUpcomingEvents(content, state);
        addSummary(content, quickAdd ? "Add a family date" : "Quick add a family date");
        EditText title = addField(content, "Name", "Family dinner, birthday…", false);
        EditText date = addField(content, "Date", "YYYY-MM-DD", false);
        date.setText(new java.text.SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new java.util.Date()));
        TextView status = addStatus(content);
        addMiniButton(content, "Save date", () -> {
            String eventTitle = title.getText().toString().trim();
            String eventDate = date.getText().toString().trim();
            if (eventTitle.isEmpty() || !eventDate.matches("\\d{4}-\\d{2}-\\d{2}")) {
                status.setText("Enter a name and a date in YYYY-MM-DD format.");
                return;
            }
            JSONObject row = new JSONObject();
            try {
                row.put("id", UUID.randomUUID().toString());
                row.put("user_id", state.optString("userId"));
                row.put("title", eventTitle);
                row.put("event_date", eventDate);
                row.put("event_type", "family");
                row.put("is_recurring", false);
            } catch (JSONException error) {
                status.setText("The date could not be prepared.");
                return;
            }
            submitRest(status, "Family date saved.", () -> requestSupabase("POST", "family_events", row), () -> {
                stateArray(state, "calendarEvents").put(row);
                saveOverlayState(state);
                refreshIfFeatureOpen(featureToRefresh);
            }, null);
        });
    }

    private void addMiniMonthView(LinearLayout content, JSONObject state) {
        Calendar month = Calendar.getInstance();
        month.set(Calendar.DAY_OF_MONTH, 1);
        addSummary(content, new java.text.SimpleDateFormat("MMMM yyyy", Locale.getDefault()).format(month.getTime()));
        GridLayout grid = new GridLayout(this);
        grid.setColumnCount(7);
        grid.setUseDefaultMargins(false);
        String[] weekdays = {"S", "M", "T", "W", "T", "F", "S"};
        for (String weekday : weekdays) addCalendarCell(grid, weekday, false, false);
        JSONArray events = stateArray(state, "calendarEvents");
        int firstWeekday = month.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY;
        int daysInMonth = month.getActualMaximum(Calendar.DAY_OF_MONTH);
        for (int blank = 0; blank < firstWeekday; blank++) addCalendarCell(grid, "", false, false);
        int today = Calendar.getInstance().get(Calendar.DAY_OF_MONTH);
        for (int day = 1; day <= daysInMonth; day++) {
            String date = String.format(Locale.US, "%04d-%02d-%02d",
                month.get(Calendar.YEAR), month.get(Calendar.MONTH) + 1, day);
            boolean hasEvent = false;
            for (int index = 0; index < events.length(); index++) {
                JSONObject event = events.optJSONObject(index);
                if (event != null && date.equals(event.optString("event_date"))) {
                    hasEvent = true;
                    break;
                }
            }
            addCalendarCell(grid, hasEvent ? day + " •" : String.valueOf(day), day == today, hasEvent);
        }
        content.addView(grid, new LinearLayout.LayoutParams(-1, -2));
    }

    private void addCalendarCell(GridLayout grid, String text, boolean today, boolean hasEvent) {
        TextView cell = new TextView(this);
        cell.setText(text);
        cell.setTextSize(10);
        cell.setGravity(Gravity.CENTER);
        cell.setTextColor(today || hasEvent ? COLOR_ACCENT : COLOR_DARK);
        if (today) cell.setBackground(rounded(COLOR_WHITE, dp(12), COLOR_ACCENT, dp(1)));
        GridLayout.LayoutParams params = new GridLayout.LayoutParams();
        params.width = 0;
        params.height = dp(30);
        params.columnSpec = GridLayout.spec(GridLayout.UNDEFINED, 1f);
        grid.addView(cell, params);
    }

    private void addLocations(LinearLayout content) {
        JSONObject state = readOverlayState();
        JSONObject profile = state.optJSONObject("profile");
        if (profile == null) {
            addSummary(content, "Sign in and complete your profile to view connected family locations.");
            return;
        }
        addSummary(content, "Connected family · current locations are visible only to accepted members.");
        JSONArray members = stateArray(state, "familyMembers");
        JSONArray locations = stateArray(state, "locations");
        addLocationRow(content, profile.optString("displayName", "You") + " (you)", state.optString("userId"), locations);
        for (int index = 0; index < members.length(); index++) {
            JSONObject member = members.optJSONObject(index);
            if (member != null) addLocationRow(content, member.optString("name", "Family member"), member.optString("id"), locations);
        }
        TextView status = addStatus(content);
        CheckBox sharing = new CheckBox(this);
        sharing.setText("Share my current location with family");
        sharing.setTextColor(COLOR_DARK);
        sharing.setChecked(profile.optBoolean("shareLocation"));
        content.addView(sharing);
        sharing.setOnCheckedChangeListener((button, checked) -> {
            sharing.setEnabled(false);
            JSONObject patch = new JSONObject();
            try {
                patch.put("share_location", checked);
                patch.put("updated_at", isoNow());
            } catch (JSONException error) {
                status.setText("Location sharing could not be changed.");
                sharing.setEnabled(true);
                return;
            }
            submitRest(status, checked ? "Location sharing is on." : "Location sharing is off.", () -> requestSupabase(
                "PATCH", "user_profiles?user_id=eq." + Uri.encode(state.optString("userId")), patch), () -> {
                try {
                    profile.put("shareLocation", checked);
                } catch (JSONException error) {
                    status.setText("Location sharing updated, but the floating view could not refresh.");
                }
                saveOverlayState(state);
                sharing.setEnabled(true);
            }, () -> {
                sharing.setChecked(!checked);
                sharing.setEnabled(true);
            });
        });
        addMiniButton(content, "Refresh my location now", () -> refreshNativeLocation(state, status));
    }

    private void addLocationRow(LinearLayout content, String name, String userId, JSONArray locations) {
        for (int index = 0; index < locations.length(); index++) {
            JSONObject location = locations.optJSONObject(index);
            if (location == null || !userId.equals(location.optString("user_id"))) continue;
            addSummary(content, name + " · " + String.format(Locale.US, "%.5f, %.5f",
                location.optDouble("latitude"), location.optDouble("longitude"))
                + " · " + location.optString("updated_at"));
            return;
        }
        addSummary(content, name + " · No recent location shared");
    }

    private void refreshNativeLocation(JSONObject state, TextView status) {
        Location location = getRecentDeviceLocation();
        if (location == null) {
            status.setText("No recent GPS fix. Enable location tracking in FamGuard first.");
            return;
        }
        JSONObject row = new JSONObject();
        try {
            row.put("user_id", state.optString("userId"));
            row.put("latitude", location.getLatitude());
            row.put("longitude", location.getLongitude());
            row.put("updated_at", isoNow());
        } catch (JSONException error) {
            status.setText("The location could not be prepared.");
            return;
        }
        submitRest(status, "Current location updated.", () -> requestSupabase("POST",
            "locations?on_conflict=user_id", row, "resolution=merge-duplicates,return=representation"), () -> {
            JSONArray locations = stateArray(state, "locations");
            JSONArray fresh = new JSONArray();
            for (int index = 0; index < locations.length(); index++) {
                JSONObject previous = locations.optJSONObject(index);
                if (previous != null && !state.optString("userId").equals(previous.optString("user_id"))) fresh.put(previous);
            }
            fresh.put(row);
            try {
                state.put("locations", fresh);
            } catch (JSONException ignored) {
                status.setText("Location updated, but the floating view could not refresh.");
            }
            saveOverlayState(state);
        }, null);
    }

    private Location getRecentDeviceLocation() {
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
            && checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null;
        LocationManager manager = (LocationManager) getSystemService(LOCATION_SERVICE);
        Location best = null;
        for (String provider : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
            try {
                Location candidate = manager.getLastKnownLocation(provider);
                if (candidate != null && (best == null || candidate.getTime() > best.getTime())) best = candidate;
            } catch (SecurityException ignored) {
                return null;
            }
        }
        return best != null && System.currentTimeMillis() - best.getTime() < 120000 ? best : null;
    }

    private void addSos(LinearLayout content) {
        JSONObject state = readOverlayState();
        if (!hasOverlaySession(state)) {
            addSummary(content, "Sign in to FamGuard once before sending SOS alerts from the floating window.");
            return;
        }
        JSONArray members = stateArray(state, "familyMembers");
        if (members.length() == 0) {
            addSummary(content, "Connect at least one family member before sending an SOS.");
            return;
        }
        addSummary(content, "Choose a situation, then confirm to alert your connected family.");
        EditText reason = addField(content, "Situation", "Describe the help you need", false);
        for (String preset : new String[]{"Medical emergency", "Feeling unsafe", "Need pickup now"}) {
            addMiniButton(content, preset, () -> reason.setText(preset));
        }
        List<String> recipientNames = new ArrayList<>();
        List<String> recipientIds = new ArrayList<>();
        recipientNames.add("All connected family");
        recipientIds.add("");
        for (int index = 0; index < members.length(); index++) {
            JSONObject member = members.optJSONObject(index);
            if (member == null) continue;
            recipientNames.add(member.optString("name", "Family member"));
            recipientIds.add(member.optString("id"));
        }
        Spinner recipients = new Spinner(this);
        recipients.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, recipientNames));
        content.addView(recipients);
        TextView status = addStatus(content);
        addMiniButton(content, "Confirm & send SOS", () -> sendNativeSos(state, reason, recipientIds.get(recipients.getSelectedItemPosition()), status));
    }

    private void sendNativeSos(JSONObject state, EditText reasonInput, String targetId, TextView status) {
        String reason = reasonInput.getText().toString().trim();
        if (reason.isEmpty() || reason.length() > 300) {
            status.setText("Enter a situation (up to 300 characters).");
            return;
        }
        Location location = getRecentDeviceLocation();
        if (location == null) {
            status.setText("A current GPS fix is needed. Turn on Location tracking in FamGuard and try again.");
            return;
        }
        JSONObject alert = new JSONObject();
        try {
            alert.put("user_id", state.optString("userId"));
            alert.put("target_user_id", targetId.isEmpty() ? JSONObject.NULL : targetId);
            alert.put("kind", "sos");
            alert.put("title", "Family SOS");
            alert.put("message", reason);
            alert.put("situation_reason", reason);
            alert.put("latitude", location.getLatitude());
            alert.put("longitude", location.getLongitude());
            alert.put("status", "active");
        } catch (JSONException error) {
            status.setText("The SOS could not be prepared.");
            return;
        }
        String recipient = targetId.isEmpty() ? "all connected family" : "your selected family member";
        submitRest(status, "SOS sent to " + recipient + ".", () -> requestSupabase("POST", "family_alerts", alert), null, null);
    }

    private void addFamilyDashboard(LinearLayout content) {
        JSONObject state = readOverlayState();
        JSONObject profile = state.optJSONObject("profile");
        if (profile == null) {
            addSummary(content, "Sign in and complete your FamGuard profile to see your family circle.");
            return;
        }
        addSummary(content, profile.optString("displayName", "FamGuard member") + " · Family ID " + profile.optString("familyCode", "not set"));
        JSONArray members = stateArray(state, "familyMembers");
        addSummary(content, members.length() + " connected family member" + (members.length() == 1 ? "" : "s"));
        for (int index = 0; index < members.length(); index++) {
            JSONObject member = members.optJSONObject(index);
            if (member != null) addSummary(content, member.optString("name") + " · " + member.optString("relationship", "Family"));
        }
        addMiniButton(content, "Copy family ID", () -> {
            android.content.ClipboardManager clipboard = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            clipboard.setPrimaryClip(android.content.ClipData.newPlainText("FamGuard family ID", profile.optString("familyCode")));
            Toast.makeText(this, "Family ID copied.", Toast.LENGTH_SHORT).show();
        });
    }

    private void addCommunity(LinearLayout content) {
        JSONObject state = readOverlayState();
        String featureToRefresh = activeFeature;
        if (!hasOverlaySession(state)) {
            addSummary(content, "Sign in to FamGuard once to share community posts here.");
            return;
        }
        JSONArray posts = stateArray(state, "posts");
        for (int index = 0; index < Math.min(posts.length(), 4); index++) {
            JSONObject post = posts.optJSONObject(index);
            if (post != null) addSummary(content, post.optString("author_name", "Family") + ": " + post.optString("content"));
        }
        EditText input = addField(content, "Write a post", "Share a small win or question", true);
        TextView status = addStatus(content);
        addMiniButton(content, "Share post", () -> {
            String text = input.getText().toString().trim();
            if (text.isEmpty() || text.length() > 500) {
                status.setText("Write a post up to 500 characters.");
                return;
            }
            JSONObject profile = state.optJSONObject("profile");
            JSONObject row = new JSONObject();
            try {
                row.put("user_id", state.optString("userId"));
                row.put("author_name", profile == null ? "FamGuard member" : profile.optString("displayName"));
                row.put("topic", "Family life");
                row.put("content", text);
            } catch (JSONException error) {
                status.setText("The post could not be prepared.");
                return;
            }
            submitRest(status, "Post shared with your community.", () -> requestSupabase("POST", "community_posts", row), () -> {
                posts.put(row);
                saveOverlayState(state);
                refreshIfFeatureOpen(featureToRefresh);
            }, null);
        });
    }

    private void refreshIfFeatureOpen(String feature) {
        if (feature != null && miniWindow != null && feature.equals(activeFeature)) {
            showFeatureWindow(feature);
        }
    }

    private void addSettings(LinearLayout content) {
        addSummary(content, "Floating launcher style · " + ("grid".equals(mode) ? "3 × 3 grid" : "snap-to-edge drawer"));
        addMiniButton(content, "Switch launcher layout", () -> {
            mode = "grid".equals(mode) ? "drawer" : "grid";
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(PREF_MODE, mode).apply();
            if (launcher != null) {
                setExpanded(false);
                buildActionsPanel();
                updateLauncherSize();
            }
            showFeatureWindow("settings");
        });
        addSummary(content, "Privacy: location sharing is off unless you turn it on in Locations.");
    }

    private TextView addStatus(LinearLayout content) {
        TextView status = new TextView(this);
        status.setTextColor(COLOR_DARK);
        status.setTextSize(12);
        status.setPadding(0, dp(8), 0, dp(4));
        content.addView(status);
        return status;
    }

    private interface RestAction {
        void run() throws Exception;
    }

    private void submitRest(TextView status, String success, RestAction action, Runnable onSuccess, Runnable onFailure) {
        status.setText("Saving…");
        overlayRequests.execute(() -> {
            try {
                action.run();
                mainHandler.post(() -> {
                    status.setText(success);
                    if (onSuccess != null) onSuccess.run();
                });
            } catch (Exception error) {
                String message = error.getMessage() == null ? "Request failed." : error.getMessage();
                mainHandler.post(() -> {
                    status.setText("Could not save: " + message);
                    if (onFailure != null) onFailure.run();
                });
            }
        });
    }

    private String requestSupabase(String method, String path, JSONObject body) throws Exception {
        return requestSupabase(method, path, body, "return=representation");
    }

    private String isoNow() {
        java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return format.format(new java.util.Date());
    }

    private String requestSupabase(String method, String path, JSONObject body, String prefer) throws Exception {
        JSONObject state = readOverlayState();
        if (!hasOverlaySession(state)) throw new IllegalStateException("Sign in to FamGuard to use this action.");
        String baseUrl = state.optString("apiUrl").replaceAll("/+$", "");
        URL url = new URL(baseUrl + "/rest/v1/" + path);
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(12000);
        connection.setRequestProperty("apikey", state.optString("anonKey"));
        connection.setRequestProperty("Authorization", "Bearer " + state.optString("accessToken"));
        connection.setRequestProperty("Content-Type", "application/json");
        connection.setRequestProperty("Prefer", prefer);
        if (body != null) {
            connection.setDoOutput(true);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
        }
        int responseCode = connection.getResponseCode();
        InputStream responseStream = responseCode < 400 ? connection.getInputStream() : connection.getErrorStream();
        String responseText = readResponse(responseStream);
        connection.disconnect();
        if (responseCode < 200 || responseCode >= 300) {
            throw new IllegalStateException("Supabase returned HTTP " + responseCode + (responseText.isEmpty() ? "." : ": " + responseText));
        }
        return responseText;
    }

    private String readResponse(InputStream input) throws Exception {
        if (input == null) return "";
        StringBuilder text = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) text.append(line);
        }
        return text.toString();
    }

    private EditText addField(LinearLayout content, String label, String hint, boolean multiline) {
        TextView caption = new TextView(this);
        caption.setText(label);
        caption.setTextColor(COLOR_DARK);
        caption.setTextSize(12);
        caption.setPadding(0, dp(8), 0, dp(4));
        content.addView(caption);
        EditText field = new EditText(this);
        field.setSingleLine(!multiline);
        field.setHint(hint);
        field.setTextSize(14);
        field.setTextColor(COLOR_DARK);
        field.setHintTextColor(Color.rgb(153, 94, 112));
        field.setPadding(dp(12), dp(8), dp(12), dp(8));
        field.setBackground(rounded(COLOR_WHITE, dp(12), COLOR_BORDER, dp(1)));
        if (multiline) field.setMinLines(3);
        content.addView(field, new LinearLayout.LayoutParams(-1, multiline ? dp(104) : dp(48)));
        return field;
    }

    private void addMiniButton(LinearLayout content, String label, Runnable action) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(label);
        button.setTextColor(COLOR_WHITE);
        button.setTextSize(12);
        button.setBackground(rounded(COLOR_ACCENT, dp(14)));
        button.setBackgroundTintList(ColorStateList.valueOf(COLOR_ACCENT));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, dp(48));
        params.topMargin = dp(12);
        content.addView(button, params);
        button.setOnClickListener(view -> action.run());
    }

    private String featureLabel(String feature) {
        for (String[] item : FEATURES) if (item[1].equals(feature)) return item[0];
        return "FamGuard";
    }

    private void dismissMiniWindow(boolean animate) {
        activeFeature = null;
        if (miniWindow == null) return;
        View closing = miniWindow;
        miniWindow = null;
        miniLayoutParams = null;
        closing.animate().cancel();
        if (animate) {
            closing.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            closing.animate()
                .alpha(0f)
                .scaleX(0.94f)
                .scaleY(0.94f)
                .setDuration(180)
                .setInterpolator(new DecelerateInterpolator())
                .withEndAction(() -> {
                    closing.setLayerType(View.LAYER_TYPE_NONE, null);
                    removeWindow(closing);
                })
                .start();
        } else {
            removeWindow(closing);
        }
    }

    private void removeWindow(View view) {
        try {
            windowManager.removeView(view);
        } catch (IllegalArgumentException ignored) {
        }
    }

    private Notification buildNotification() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
        );
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle("FamGuard floating launcher")
            .setContentText("Tap the FamGuard bubble to open quick actions.")
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Floating launcher", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Keeps the user-enabled FamGuard overlay launcher available.");
        ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).createNotificationChannel(channel);
    }

    private GradientDrawable circle(int color) {
        return rounded(color, dp(30));
    }

    private GradientDrawable rounded(int color, int radius) {
        return rounded(color, radius, color, 0);
    }

    private GradientDrawable rounded(int color, int radius, int strokeColor, int strokeWidth) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(radius);
        if (strokeWidth > 0) drawable.setStroke(strokeWidth, strokeColor);
        return drawable;
    }

    private int displayWidth() {
        DisplayMetrics metrics = new DisplayMetrics();
        windowManager.getDefaultDisplay().getMetrics(metrics);
        return metrics.widthPixels;
    }

    private int displayHeight() {
        DisplayMetrics metrics = new DisplayMetrics();
        windowManager.getDefaultDisplay().getMetrics(metrics);
        return metrics.heightPixels;
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }

    @Override
    public void onDestroy() {
        if (edgeAnimator != null) edgeAnimator.cancel();
        if (actionsPanel != null) actionsPanel.animate().cancel();
        if (miniWindow != null) dismissMiniWindow(false);
        if (launcher != null && windowManager != null) removeWindow(launcher);
        launcher = null;
        overlayRequests.shutdownNow();
        stopForeground(true);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    public static void ensureRunning(Context context) {
        Intent intent = new Intent(context, FloatingOverlayService.class);
        ContextCompat.startForegroundService(context, intent);
    }

    private final class FeatureIconView extends View implements android.graphics.drawable.Drawable.Callback {
        private final String feature;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        FeatureIconView(Context context, String feature) {
            super(context);
            this.feature = feature;
            paint.setColor(COLOR_ACCENT);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(dp(2));
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float scale = Math.min(getWidth(), getHeight()) / 24f;
            canvas.save();
            canvas.translate((getWidth() - 24 * scale) / 2f, (getHeight() - 24 * scale) / 2f);
            canvas.scale(scale, scale);
            Path path = new Path();
            switch (feature) {
                case "home":
                    path.moveTo(3, 10); path.lineTo(12, 3); path.lineTo(21, 10);
                    path.lineTo(21, 20); path.lineTo(14, 20); path.lineTo(14, 13);
                    path.lineTo(10, 13); path.lineTo(10, 20); path.lineTo(3, 20); path.close();
                    canvas.drawPath(path, paint);
                    break;
                case "location":
                    path.moveTo(12, 22); path.cubicTo(12, 22, 4, 15, 4, 10);
                    path.arcTo(4, 2, 20, 18, -90, 360, false);
                    canvas.drawPath(path, paint);
                    canvas.drawCircle(12, 10, 2.5f, paint);
                    break;
                case "calendar":
                    canvas.drawRoundRect(3, 5, 21, 21, 2, 2, paint);
                    canvas.drawLine(8, 3, 8, 7, paint); canvas.drawLine(16, 3, 16, 7, paint);
                    canvas.drawLine(3, 10, 21, 10, paint);
                    break;
                case "famdash":
                    canvas.drawCircle(9, 8, 4, paint);
                    path.moveTo(2, 21); path.lineTo(2, 19); path.cubicTo(2, 15, 5, 14, 9, 14);
                    path.cubicTo(13, 14, 16, 16, 16, 19);
                    path.moveTo(16, 4); path.cubicTo(21, 4, 22, 10, 18, 12);
                    canvas.drawPath(path, paint);
                    break;
                case "community":
                    canvas.drawRoundRect(3, 3, 21, 18, 5, 5, paint);
                    path.moveTo(8, 18); path.lineTo(5, 22); path.lineTo(5, 18);
                    canvas.drawPath(path, paint);
                    break;
                case "settings":
                    canvas.drawCircle(12, 12, 8, paint);
                    canvas.drawCircle(12, 12, 3, paint);
                    for (int angle = 0; angle < 360; angle += 45) {
                        double radians = Math.toRadians(angle);
                        canvas.drawLine(12 + (float) Math.cos(radians) * 9, 12 + (float) Math.sin(radians) * 9,
                            12 + (float) Math.cos(radians) * 11, 12 + (float) Math.sin(radians) * 11, paint);
                    }
                    break;
                case "sos":
                    path.moveTo(12, 3); path.lineTo(22, 21); path.lineTo(2, 21); path.close();
                    canvas.drawPath(path, paint); canvas.drawLine(12, 9, 12, 14, paint);
                    canvas.drawCircle(12, 17, 0.6f, paint);
                    break;
                case "add-event":
                    canvas.drawLine(12, 5, 12, 19, paint); canvas.drawLine(5, 12, 19, 12, paint);
                    break;
                case "tasks":
                    path.moveTo(5, 12); path.lineTo(9, 16); path.lineTo(19, 6);
                    canvas.drawPath(path, paint);
                    break;
                case "close":
                    canvas.drawLine(6, 6, 18, 18, paint); canvas.drawLine(18, 6, 6, 18, paint);
                    break;
                default:
                    canvas.drawCircle(12, 12, 8, paint);
            }
            canvas.restore();
        }

        @Override public void invalidateDrawable(android.graphics.drawable.Drawable who) { invalidate(); }
        @Override public void scheduleDrawable(android.graphics.drawable.Drawable who, Runnable what, long when) { postDelayed(what, when); }
        @Override public void unscheduleDrawable(android.graphics.drawable.Drawable who, Runnable what) { removeCallbacks(what); }
    }
}
