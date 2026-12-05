package ru.javazero.users;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class UsersApplication {
    private static final String SERVICE = env("SERVICE_NAME", "users-service");
    private static final Pattern ID_PATH = Pattern.compile("^/users/(\\d+)$");

    private UsersApplication() {}

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(env("PORT", "8080"));
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.createContext("/", UsersApplication::handle);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.start();
        log("started on port " + port);
    }

    private static void handle(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();
        String path = exchange.getRequestURI().getPath();
        log(method + " " + path);

        try {
            if ("OPTIONS".equals(method)) {
                send(exchange, 204, "");
                return;
            }
            if ("GET".equals(method) && "/health".equals(path)) {
                send(exchange, 200, "{\"status\":\"ok\",\"service\":\"" + SERVICE + "\"}");
                return;
            }
            if ("GET".equals(method) && "/ready".equals(path)) {
                readiness(exchange);
                return;
            }
            if ("GET".equals(method) && "/users".equals(path)) {
                listUsers(exchange);
                return;
            }
            if ("POST".equals(method) && "/users".equals(path)) {
                createUser(exchange);
                return;
            }

            Matcher idMatcher = ID_PATH.matcher(path);
            if (idMatcher.matches()) {
                long id = Long.parseLong(idMatcher.group(1));
                switch (method) {
                    case "GET" -> getUser(exchange, id);
                    case "PUT" -> updateUser(exchange, id);
                    case "DELETE" -> deleteUser(exchange, id);
                    default -> sendError(exchange, 405, "method not allowed");
                }
                return;
            }
            sendError(exchange, 404, "route not found");
        } catch (IllegalArgumentException ex) {
            sendError(exchange, 400, ex.getMessage());
        } catch (SQLException ex) {
            log("database error: " + ex.getMessage());
            if ("23505".equals(ex.getSQLState())) {
                sendError(exchange, 409, "email already exists");
            } else {
                sendError(exchange, 500, "database operation failed");
            }
        } catch (Exception ex) {
            log("unexpected error: " + ex.getMessage());
            sendError(exchange, 500, "internal server error");
        }
    }

    private static void readiness(HttpExchange exchange) throws SQLException, IOException {
        try (Connection connection = openConnection();
             Statement statement = connection.createStatement();
             ResultSet ignored = statement.executeQuery("SELECT 1")) {
            send(exchange, 200, "{\"status\":\"ok\",\"service\":\"" + SERVICE + "\"}");
        }
    }

    private static void listUsers(HttpExchange exchange) throws SQLException, IOException {
        String sql = "SELECT id, name, email, created_at FROM users ORDER BY id";
        List<String> users = new ArrayList<>();
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql);
             ResultSet result = statement.executeQuery()) {
            while (result.next()) {
                users.add(toJson(result));
            }
        }
        send(exchange, 200, "[" + String.join(",", users) + "]");
    }

    private static void getUser(HttpExchange exchange, long id) throws SQLException, IOException {
        String sql = "SELECT id, name, email, created_at FROM users WHERE id = ?";
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setLong(1, id);
            try (ResultSet result = statement.executeQuery()) {
                if (!result.next()) {
                    sendError(exchange, 404, "user not found");
                    return;
                }
                send(exchange, 200, toJson(result));
            }
        }
    }

    private static void createUser(HttpExchange exchange) throws SQLException, IOException {
        String body = readBody(exchange);
        String name = requiredString(body, "name");
        String email = requiredString(body, "email");
        if (!email.contains("@")) {
            throw new IllegalArgumentException("email must contain @");
        }

        String sql = "INSERT INTO users(name, email) VALUES (?, ?) RETURNING id, name, email, created_at";
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setString(1, name);
            statement.setString(2, email);
            try (ResultSet result = statement.executeQuery()) {
                result.next();
                String json = toJson(result);
                log("created user id=" + result.getLong("id"));
                send(exchange, 201, json);
            }
        }
    }

    private static void updateUser(HttpExchange exchange, long id) throws SQLException, IOException {
        String body = readBody(exchange);
        String name = requiredString(body, "name");
        String email = requiredString(body, "email");
        if (!email.contains("@")) {
            throw new IllegalArgumentException("email must contain @");
        }

        String sql = "UPDATE users SET name = ?, email = ? WHERE id = ? " +
            "RETURNING id, name, email, created_at";
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setString(1, name);
            statement.setString(2, email);
            statement.setLong(3, id);
            try (ResultSet result = statement.executeQuery()) {
                if (!result.next()) {
                    sendError(exchange, 404, "user not found");
                    return;
                }
                log("updated user id=" + id);
                send(exchange, 200, toJson(result));
            }
        }
    }

    private static void deleteUser(HttpExchange exchange, long id) throws SQLException, IOException {
        try (Connection connection = openConnection();
             PreparedStatement statement = connection.prepareStatement("DELETE FROM users WHERE id = ?")) {
            statement.setLong(1, id);
            if (statement.executeUpdate() == 0) {
                sendError(exchange, 404, "user not found");
                return;
            }
        }
        log("deleted user id=" + id);
        send(exchange, 204, "");
    }

    private static String toJson(ResultSet result) throws SQLException {
        long id = result.getLong("id");
        String name = escape(result.getString("name"));
        String email = escape(result.getString("email"));
        OffsetDateTime createdAt = result.getObject("created_at", OffsetDateTime.class);
        return "{\"id\":" + id +
            ",\"name\":\"" + name + "\"" +
            ",\"email\":\"" + email + "\"" +
            ",\"createdAt\":\"" + createdAt + "\"}";
    }

    private static Connection openConnection() throws SQLException {
        String host = env("DB_HOST", "localhost");
        String port = env("DB_PORT", "5432");
        String database = env("DB_NAME", "java_zero_coursework");
        String url = "jdbc:postgresql://" + host + ":" + port + "/" + database;
        return DriverManager.getConnection(url, env("DB_USER", "java_zero"),
            env("DB_PASSWORD", "java_zero_local_password"));
    }

    private static String readBody(HttpExchange exchange) throws IOException {
        return new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
    }

    private static String requiredString(String json, String field) {
        Pattern pattern = Pattern.compile("\\\"" + Pattern.quote(field) +
            "\\\"\\s*:\\s*\\\"((?:\\\\.|[^\\\"])*)\\\"");
        Matcher matcher = pattern.matcher(json);
        if (!matcher.find() || matcher.group(1).isBlank()) {
            throw new IllegalArgumentException(field + " is required");
        }
        return matcher.group(1)
            .replace("\\\"", "\"")
            .replace("\\n", "\n")
            .replace("\\\\", "\\");
    }

    private static String escape(String value) {
        return value.replace("\\", "\\\\")
            .replace("\"", "\\\"")
            .replace("\n", "\\n")
            .replace("\r", "\\r");
    }

    private static void sendError(HttpExchange exchange, int status, String message) throws IOException {
        send(exchange, status, "{\"error\":\"" + escape(message) + "\"}");
    }

    private static void send(HttpExchange exchange, int status, String body) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        exchange.getResponseHeaders().set("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
        exchange.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        if (status == 204) {
            exchange.sendResponseHeaders(status, -1);
        } else {
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
        }
        exchange.close();
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    private static void log(String message) {
        System.out.println("[" + SERVICE + "] " + message);
    }
}
