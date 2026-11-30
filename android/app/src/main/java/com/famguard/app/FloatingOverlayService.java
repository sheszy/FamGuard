package com.famguard.app;

import android.animation.ValueAnimator;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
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
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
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
    static final String ACTION_UPDATE_MODE = "com.famguard.app.UPDATE_FLOATING_MODE";
    private static final String CHANNEL_ID = "famguard_floating_launcher";
    private static final String PREF_QUICK_TASKS = "quick_tasks";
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
        ValueAnimator animator = ValueAnimator.ofInt(layoutParams.x, targetX);
        animator.setDuration(240);
        animator.setInterpolator(new DecelerateInterpolator());
        animator.addUpdateListener(value -> {
            if (launcher == null || layoutParams == null) return;
            layoutParams.x = (int) value.getAnimatedValue();
            windowManager.updateViewLayout(launcher, layoutParams);
        });
        animator.start();
    }

    private void setExpanded(boolean open) {
        if (launcher == null || layoutParams == null || expanded == open) return;
        expanded = open;
        if (open) {
            arrangeChildren();
            actionsPanel.setVisibility(View.VISIBLE);
            actionsPanel.setAlpha(0f);
            actionsPanel.setScaleX(0.9f);
            actionsPanel.setScaleY(0.9f);
            updateLauncherBounds();
            actionsPanel.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(240)
                .setInterpolator(new OvershootInterpolator(0.7f))
                .start();
        } else {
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
        windowManager.addView(miniWindow, miniLayoutParams);
        miniWindow.post(() -> {
            if (miniWindow != card || miniLayoutParams == null) return;
            miniLayoutParams.y = Math.max(dp(8), (displayHeight() - card.getHeight()) / 2);
            windowManager.updateViewLayout(card, miniLayoutParams);
        });
        miniWindow.setAlpha(0f);
        miniWindow.setScaleX(0.94f);
        miniWindow.setScaleY(0.94f);
        miniWindow.animate()
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(230)
            .setInterpolator(new DecelerateInterpolator())
            .start();
    }

    private void populateMiniContent(String feature, LinearLayout content) {
        switch (feature) {
            case "home":
                addSummary(content, "Today's family overview");
                addQuickTasks(content);
                addMiniButton(content, "Open Home in FamGuard", () -> launchFeatureInApp("home"));
                return;
            case "location":
                addSummary(content, "Review and change this device's private location settings in FamGuard.");
                addMiniButton(content, "Manage Locations", () -> launchFeatureInApp("location"));
                return;
            case "calendar":
            case "add-event":
                addSummary(content, "Create a date draft here, then open FamGuard to add it to your family calendar.");
                android.content.SharedPreferences drafts = getSharedPreferences(PREFS, MODE_PRIVATE);
                EditText eventTitle = addField(content, "Event title", "Add a family event", false);
                eventTitle.setText(drafts.getString("event_draft_title", ""));
                EditText eventDate = addField(content, "Date", "YYYY-MM-DD", false);
                eventDate.setText(drafts.getString("event_draft_date", ""));
                addMiniButton(content, "Save draft", () -> {
                    String title = eventTitle.getText().toString().trim();
                    if (title.isEmpty()) {
                        Toast.makeText(this, "Enter an event title before saving the draft.", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    drafts.edit()
                        .putString("event_draft_title", title)
                        .putString("event_draft_date", eventDate.getText().toString().trim())
                        .apply();
                    Toast.makeText(this, "Draft saved on this device. Open FamGuard to add it to your family calendar.", Toast.LENGTH_LONG).show();
                });
                addMiniButton(content, "Open Add a family date", () -> launchFeatureInApp("add-event"));
                return;
            case "famdash":
                addSummary(content, "View your private profile, connected family, and pending connection requests.");
                addMiniButton(content, "Open Fam-Dash", () -> launchFeatureInApp("famdash"));
                return;
            case "community":
                addSummary(content, "Save a post draft on this device or open the signed-in FamGuard composer to share it.");
                android.content.SharedPreferences postDrafts = getSharedPreferences(PREFS, MODE_PRIVATE);
                EditText postDraft = addField(content, "Your post", "Write a note for your community", true);
                postDraft.setText(postDrafts.getString("community_draft", ""));
                addMiniButton(content, "Save post draft", () -> {
                    String text = postDraft.getText().toString().trim();
                    postDrafts.edit().putString("community_draft", text).apply();
                    Toast.makeText(this, "Post draft saved on this device.", Toast.LENGTH_SHORT).show();
                });
                addMiniButton(content, "Write a post in FamGuard", () -> launchFeatureInApp("community"));
                return;
            case "settings":
                addSummary(content, "Choose how the FamGuard floating launcher opens.");
                addMiniButton(content, "Switch launcher layout", this::toggleLauncherMode);
                addMiniButton(content, "Open Settings in FamGuard", () -> launchFeatureInApp("settings"));
                return;
            case "tasks":
                addSummary(content, "Manage your daily checklist on the Home screen.");
                addMiniButton(content, "Open Home tasks", () -> launchFeatureInApp("tasks"));
                return;
            case "sos":
                addSummary(content, "Open the verified SOS flow to choose recipients and confirm before sending an alert.");
                addMiniButton(content, "Start secure SOS flow", () -> launchFeatureInApp("sos"));
                return;
            default:
                addSummary(content, "Open FamGuard to use this feature.");
                addMiniButton(content, "Open in FamGuard", () -> launchFeatureInApp(feature));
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

    private void addQuickTasks(LinearLayout content) {
        addSummary(content, "Quick tasks · saved on this device");
        EditText taskInput = addField(content, "New task", "What needs doing today?", false);
        addMiniButton(content, "Add task", () -> {
            String title = taskInput.getText().toString().trim();
            if (title.isEmpty()) {
                Toast.makeText(this, "Enter a task before adding it.", Toast.LENGTH_SHORT).show();
                return;
            }
            JSONArray tasks = readQuickTasks();
            JSONObject task = new JSONObject();
            try {
                task.put("title", title);
                task.put("done", false);
                tasks.put(task);
            } catch (JSONException error) {
                Toast.makeText(this, "The task could not be added.", Toast.LENGTH_SHORT).show();
                return;
            }
            saveQuickTasks(tasks);
            showFeatureWindow("home");
        });

        JSONArray tasks = readQuickTasks();
        if (tasks.length() == 0) {
            addSummary(content, "No quick tasks yet. Add one above or open FamGuard for your synced task list.");
            return;
        }
        for (int index = 0; index < tasks.length(); index++) {
            JSONObject task = tasks.optJSONObject(index);
            if (task == null) continue;
            final int taskIndex = index;
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            CheckBox checkBox = new CheckBox(this);
            checkBox.setText(task.optString("title"));
            checkBox.setTextColor(COLOR_DARK);
            checkBox.setTextSize(13);
            checkBox.setChecked(task.optBoolean("done"));
            row.addView(checkBox, new LinearLayout.LayoutParams(0, -2, 1f));
            Button remove = new Button(this);
            remove.setAllCaps(false);
            remove.setText("Remove");
            remove.setTextSize(10);
            row.addView(remove, new LinearLayout.LayoutParams(-2, dp(42)));
            content.addView(row);
            checkBox.setOnCheckedChangeListener((button, checked) -> updateQuickTask(taskIndex, "done", checked));
            remove.setOnClickListener(view -> {
                JSONArray currentTasks = readQuickTasks();
                if (taskIndex < currentTasks.length()) {
                    currentTasks.remove(taskIndex);
                    saveQuickTasks(currentTasks);
                    showFeatureWindow("home");
                }
            });
        }
    }

    private JSONArray readQuickTasks() {
        try {
            return new JSONArray(getSharedPreferences(PREFS, MODE_PRIVATE).getString(PREF_QUICK_TASKS, "[]"));
        } catch (JSONException error) {
            Toast.makeText(this, "Saved quick tasks could not be read.", Toast.LENGTH_SHORT).show();
            return new JSONArray();
        }
    }

    private void updateQuickTask(int index, String key, boolean value) {
        JSONArray tasks = readQuickTasks();
        JSONObject task = tasks.optJSONObject(index);
        if (task == null) return;
        try {
            task.put(key, value);
        } catch (JSONException error) {
            Toast.makeText(this, "The task could not be updated.", Toast.LENGTH_SHORT).show();
            return;
        }
        saveQuickTasks(tasks);
    }

    private void saveQuickTasks(JSONArray tasks) {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(PREF_QUICK_TASKS, tasks.toString()).apply();
    }

    private void toggleLauncherMode() {
        mode = "grid".equals(mode) ? "drawer" : "grid";
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(PREF_MODE, mode).apply();
        if (launcher != null) {
            setExpanded(false);
            buildActionsPanel();
            updateLauncherSize();
        }
        showFeatureWindow("settings");
    }

    private void launchFeatureInApp(String feature) {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(PREF_PENDING_FEATURE, feature).apply();
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("com.famguard.app://feature/" + feature), this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(intent);
        dismissMiniWindow(true);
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
        if (miniWindow == null) return;
        View closing = miniWindow;
        miniWindow = null;
        miniLayoutParams = null;
        if (animate) {
            closing.animate()
                .alpha(0f)
                .scaleX(0.94f)
                .scaleY(0.94f)
                .setDuration(180)
                .setInterpolator(new DecelerateInterpolator())
                .withEndAction(() -> removeWindow(closing))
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
        if (miniWindow != null) dismissMiniWindow(false);
        if (launcher != null && windowManager != null) removeWindow(launcher);
        launcher = null;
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
